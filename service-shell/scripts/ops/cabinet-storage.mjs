import {
  confirmedProfileContext,
  projectPublishedTutorAds,
  projectTutorProfile,
  savedLegacyTutorProfile,
} from "./cabinet-tutor-context.mjs";
import { messageContinuation } from "./cabinet-import-progress.mjs";
import { readOwnedFeedMedia } from "./cabinet-owned-feed-media.mjs";
import { STAFF_SCHEMA, staffCommand } from "./staff-storage.mjs";
import { projectMessengerMedia } from "./cabinet-messenger-media.mjs";
import { readLinkedFeed } from "./cabinet-linked-feed.mjs";
import {
  initialCabinetAiSettings,
  managedAiModels,
  readVerifiedAiHistory,
} from "./cabinet-ai-settings.mjs";
import { DurableObject } from "cloudflare:workers";
import { activeTrackerProjects } from "./tracker-inventory.mjs";
import { historicalDobryninaMedia } from "./cabinet-media.mjs";
import { template } from "./owner-checklist.mjs";
import {
  allowedLegacyAccounts,
  digest,
  equal,
  protectCredentials,
  random,
} from "./cabinet-admin.mjs";
import {
  checkConnection,
  getToken,
  IMPORT_STEPS_PER_BATCH,
  PAGE_SIZE,
  readAdvance,
  readBalance,
  readPage,
  readListingStatistics,
  readStatistics,
} from "./cabinet-source.mjs";

const CREATE = `
  CREATE TABLE IF NOT EXISTS login_directory (login TEXT PRIMARY KEY, workspace TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS cabinet_activity (slot INTEGER PRIMARY KEY CHECK(slot=1), active INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS connection (id TEXT PRIMARY KEY, metadata TEXT NOT NULL, encrypted TEXT);
  CREATE TABLE IF NOT EXISTS job (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS items (kind TEXT NOT NULL, parent TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind, parent, id));
  CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL, salt TEXT NOT NULL,
    verifier TEXT NOT NULL, temporary_until INTEGER, revoked_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, employee_id TEXT NOT NULL, expiry INTEGER NOT NULL,
    FOREIGN KEY(employee_id) REFERENCES employees(id)
  );
  CREATE INDEX IF NOT EXISTS session_employee ON sessions(employee_id);
  CREATE TABLE IF NOT EXISTS access_links (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL, revoked_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS access_sessions (
    token TEXT PRIMARY KEY, link_id TEXT NOT NULL REFERENCES access_links(id), expiry INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS access_session_link ON access_sessions(link_id);
  CREATE TABLE IF NOT EXISTS sandbox_state (
    area TEXT PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cabinet_portrait (
    slot INTEGER PRIMARY KEY CHECK(slot=1), key TEXT NOT NULL, updated TEXT NOT NULL, image BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS owner_checklist (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, item TEXT NOT NULL
  );
`;
const hour = 3600000;
const refreshInterval = 6 * hour;
const readSections = [
  "stats",
  "balance",
  "advance",
  "media",
  "ad-metrics",
  "autoload",
  "metrics-week",
  "metrics-yesterday",
];
const encode = (value) => JSON.stringify(value);
const own = (error, status) => ({ error, status });
const encoder = new TextEncoder();
const nowIso = () => new Date().toISOString();
const expose = ({ id, name, login, temporary_until, revoked_at }) => ({
  id,
  name,
  login,
  role: "tester",
  temporaryUntil: temporary_until,
  revokedAt: revoked_at,
});
const passwordVersion = "v2:";
async function verifier(env, password, salt, legacy = false) {
  let material = encoder.encode(password);
  if (!legacy) {
    if (!/^[a-f0-9]{64}$/.test(env.CABINET_CONNECTION_KEY || "")) {
      throw new Error("password_keys_unavailable");
    }
    const pepper = await crypto.subtle.importKey(
      "raw",
      encoder.encode(env.CABINET_CONNECTION_KEY),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    material = await crypto.subtle.sign(
      "HMAC",
      pepper,
      encoder.encode("Cantor employee password v2\0" + password),
    );
  }
  const key = await crypto.subtle.importKey("raw", material, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: encoder.encode(salt),
      iterations: legacy ? 600000 : 100000,
    },
    key,
    256,
  );
  return (
    (legacy ? "" : passwordVersion) +
    Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
}
async function newPassword(env, password = random(16)) {
  const salt = random(16);
  return { salt, password, verifier: await verifier(env, password, salt) };
}

export class CabinetStorage extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(CREATE);
    this.sql.exec(STAFF_SCHEMA);
  }
  staff(command) {
    return staffCommand(this, command);
  }
  // Reserve aliases permanently. Reissuing for the same cabinet keeps the login stable.
  reserveLogin(base, id) {
    let login = base;
    for (let suffix = 2; ; suffix++) {
      const owner = this.lookupLogin(login);
      if (owner === id) return login;
      if (!owner) {
        this.sql.exec("INSERT INTO login_directory VALUES (?,?)", login, id);
        return login;
      }
      login = base + "-" + suffix;
    }
  }
  lookupLogin(login) {
    return (
      this.one("SELECT workspace FROM login_directory WHERE login=?", login)?.workspace ?? null
    );
  }
  isActive() {
    return this.one("SELECT active FROM cabinet_activity WHERE slot=1")?.active !== 0;
  }
  async setActivity(active) {
    if (!this.job()) return own("cabinet_not_found", 404);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT OR REPLACE INTO cabinet_activity VALUES (1,?)", Number(active));
      if (!active) {
        this.sql.exec("DELETE FROM sessions");
        this.sql.exec("DELETE FROM access_sessions");
        this.sql.exec("DELETE FROM staff_delegations");
      }
    });
    if (active && !this.sandbox()) await this.ctx.storage.setAlarm(Date.now() + 250);
    return { active };
  }
  async issueLogin(login, name, employeeId = "cabinet") {
    const secret = await newPassword(this.env);
    if (employeeId === "cabinet" && !this.job()) return own("cabinet_not_found", 404);
    if (
      employeeId !== "cabinet" &&
      !this.one("SELECT id FROM staff_grants WHERE id=? AND revoked_at IS NULL", employeeId)
    )
      return own("staff_not_found", 404);
    if (this.one("SELECT id FROM employees WHERE login=? AND id!=?", login, employeeId))
      return own("employee_exists", 409);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM sessions WHERE employee_id=?", employeeId);
      this.sql.exec("DELETE FROM staff_sessions WHERE staff_id=?", employeeId);
      this.sql.exec(
        "INSERT OR REPLACE INTO employees VALUES (?,?,?,?,?,NULL,NULL)",
        employeeId,
        login,
        name,
        secret.salt,
        secret.verifier,
      );
    });
    return { login, password: secret.password };
  }
  attachStaff(token, grant) {
    if (!this.isActive()) return false;
    if (!this.job() || grant.expiry <= Date.now()) return false;
    this.sql.exec("DELETE FROM staff_delegations WHERE expiry<=?", Date.now());
    this.sql.exec(
      "INSERT OR REPLACE INTO staff_delegations VALUES(?,?,?,?)",
      token,
      grant.id,
      grant.name,
      grant.expiry,
    );
    return true;
  }
  one(query, ...args) {
    return this.sql.exec(query, ...args).toArray()[0];
  }
  rows(query, ...args) {
    return this.sql.exec(query, ...args).toArray();
  }
  checklist() {
    const items = new Map(template.map((item) => [item.id, item]));
    for (const { id, item } of this.rows(
      "SELECT id, item FROM owner_checklist ORDER BY position, id",
    )) {
      items.set(id, JSON.parse(item));
    }
    return [...items.values()];
  }
  updateChecklist(command) {
    const current = this.checklist();
    if (command.action === "add") {
      if (current.length >= 50) return own("checklist_limit", 409);
      const item = {
        id: random(12),
        group: "Дополнительно",
        title: command.title,
        note: "",
        done: false,
      };
      this.sql.exec(
        "INSERT INTO owner_checklist VALUES (?,?,?)",
        item.id,
        current.length,
        encode(item),
      );
      return { item };
    }
    const item = current.find((item) => item.id === command.id);
    if (!item) return own("checklist_item_not_found", 404);
    const next = { ...item, ...command.update };
    this.sql.exec(
      "INSERT INTO owner_checklist VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET item=excluded.item",
      item.id,
      current.indexOf(item),
      encode(next),
    );
    return { item: next };
  }
  connections() {
    return this.rows("SELECT metadata FROM connection ORDER BY id LIMIT 100").map(({ metadata }) =>
      JSON.parse(metadata),
    );
  }
  connection(id) {
    const row = this.one("SELECT metadata FROM connection WHERE id=?", id);
    return row ? JSON.parse(row.metadata) : null;
  }
  register(metadata) {
    const current = this.connection(metadata.id);
    if (current) return { ok: true };
    if (this.one("SELECT COUNT(*) AS count FROM connection").count >= 100)
      return own("inventory_limit", 409);
    this.sql.exec(
      "INSERT INTO connection (id, metadata) VALUES (?,?)",
      metadata.id,
      encode(metadata),
    );
    return { ok: true };
  }
  sandboxAssignments(id, staffIds) {
    const metadata = this.connection(id);
    if (!metadata || metadata.source !== "sandbox") return own("cabinet_not_found", 404);
    const staff = this.staff({ action: "list" }).filter(
      (person) => person.cabinetScope === "assigned" && !person.revokedAt,
    );
    if (staffIds !== undefined) {
      if (
        !Array.isArray(staffIds) ||
        staffIds.length > 100 ||
        !staffIds.every((staffId) => staff.some(({ id }) => id === staffId))
      )
        return own("invalid_staff_grant", 400);
      metadata.assignedStaffIds = [...new Set(staffIds)];
      this.sql.exec("UPDATE connection SET metadata=? WHERE id=?", encode(metadata), id);
    }
    return {
      staff,
      assignedStaffIds: (metadata.assignedStaffIds || []).filter((id) =>
        staff.some((person) => person.id === id),
      ),
    };
  }
  sandbox() {
    const job = this.job();
    return Boolean(job && this.connection(job.id)?.source === "sandbox");
  }
  sandboxState(token, area, patch) {
    const identity = this.identify(token);
    if (!identity || identity.mustChangePassword) return own("unauthorized", 401);
    if (!identity.sandbox) return own("sandbox_required", 403);
    return this.ctx.storage.transactionSync(() => {
      const row = this.one("SELECT revision,value FROM sandbox_state WHERE area=?", area);
      const current = {
        area,
        revision: row?.revision ?? 0,
        value: row ? JSON.parse(row.value) : null,
      };
      if (!patch) return current;
      if (patch.revision !== current.revision) return own("sandbox_conflict", 409);
      const revision = current.revision + 1;
      this.sql.exec(
        "INSERT OR REPLACE INTO sandbox_state VALUES(?,?,?)",
        area,
        revision,
        encode(patch.value),
      );
      return { area, revision, value: patch.value };
    });
  }
  configure(metadata, encrypted) {
    if (this.sandbox()) return own("sandbox_required", 409);
    if (this.job()?.status === "running" || this.job()?.status === "queued")
      return own("connection_busy", 409);
    this.sql.exec(
      "INSERT INTO connection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET metadata=excluded.metadata, encrypted=excluded.encrypted",
      metadata.id,
      encode(metadata),
      encrypted,
    );
    this.cachedToken = null;
    return { ok: true };
  }
  job() {
    const row = this.one("SELECT value FROM job WHERE id=1");
    return row ? JSON.parse(row.value) : null;
  }
  storeJob(value) {
    this.sql.exec(
      "INSERT INTO job VALUES (1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
      encode(value),
    );
  }
  summary() {
    const job = this.job();
    if (!job) return null;
    const {
      id,
      status,
      phase,
      page,
      steps,
      attempts,
      nextAt,
      updatedAt,
      startedAt,
      error,
      partial,
      unavailable,
      observed,
      coverage,
      autoAt,
    } = job;
    return {
      id,
      active: this.isActive(),
      status,
      phase,
      page,
      steps,
      attempts,
      nextAt,
      updatedAt,
      startedAt,
      error,
      partial,
      unavailable,
      observed,
      coverage,
      autoAt,
    };
  }
  details() {
    const info = this.summary();
    const employees = this.rows(
      "SELECT id, name, login, temporary_until, revoked_at FROM employees ORDER BY name, login",
    ).map(expose);
    const imported = Object.fromEntries(
      this.rows("SELECT kind,COUNT(*) AS total FROM items GROUP BY kind").map(({ kind, total }) => [
        kind,
        total,
      ]),
    );
    const accessLinks = this.rows(
      "SELECT id, name, created_at AS createdAt, revoked_at AS revokedAt FROM access_links ORDER BY created_at DESC",
    );
    const legacy = employees
      .filter((e) => e.id !== "cabinet")
      .map(({ id, name, revokedAt }) => ({
        id,
        name,
        revokedAt,
        legacy: true,
      }));
    return {
      active: Boolean(info?.active),
      login: this.employee("cabinet")?.login ?? null,
      cabinet: info,
      accessLinks,
      legacy,
      imported,
      portrait: this.portraitInfo() ?? null,
    };
  }
  portraitInfo() {
    return this.one("SELECT key,updated AS uploadedAt FROM cabinet_portrait WHERE slot=1");
  }
  approvedPortrait(token, key) {
    if (!this.identify(token)) return null;
    return (
      this.one("SELECT image FROM cabinet_portrait WHERE slot=1 AND key=?", key)?.image ?? null
    );
  }
  ownerPortrait() {
    return this.one("SELECT image FROM cabinet_portrait WHERE slot=1")?.image ?? null;
  }
  setPortrait(bytes) {
    if (!this.job()) return own("cabinet_not_found", 404);
    this.sql.exec(
      "INSERT OR REPLACE INTO cabinet_portrait VALUES(1,?,?,?)",
      random(),
      nowIso(),
      bytes,
    );
    return { portrait: this.portraitInfo() };
  }
  async activate(metadata) {
    const previous = this.job();
    if (previous) {
      if (previous.nextAt && !(await this.ctx.storage.getAlarm()))
        await this.ctx.storage.setAlarm(previous.nextAt);
      return { cabinet: this.summary(), replayed: true };
    }
    if (metadata.source === "sandbox") {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          "INSERT OR IGNORE INTO connection(id,metadata) VALUES(?,?)",
          metadata.id,
          encode(metadata),
        );
        const at = nowIso();
        this.storeJob({
          id: metadata.id,
          status: "ready",
          phase: "done",
          page: 0,
          steps: 0,
          attempts: 0,
          startedAt: at,
          updatedAt: at,
          nextAt: null,
          error: null,
          partial: false,
        });
      });
      return { cabinet: this.summary(), replayed: false };
    }
    if (
      metadata.source === "configured" &&
      !this.one(
        "SELECT encrypted FROM connection WHERE id=? AND encrypted IS NOT NULL",
        metadata.id,
      )
    ) {
      return own("connection_unavailable", 409);
    }
    const nextAt = Date.now() + 250;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "INSERT OR IGNORE INTO connection (id,metadata) VALUES (?,?)",
        metadata.id,
        encode(metadata),
      );
      this.storeJob({
        id: metadata.id,
        status: "queued",
        phase: "profile",
        page: 0,
        chatId: "",
        steps: 0,
        attempts: 0,
        partial: false,
        startedAt: nowIso(),
        updatedAt: nowIso(),
        nextAt,
        error: null,
      });
    });
    await this.ctx.storage.setAlarm(nextAt);
    return { cabinet: this.summary(), replayed: false };
  }
  async refresh(session) {
    if (!this.isActive()) return own("cabinet_inactive", 409);
    if (this.sandbox()) return own("sandbox_has_no_avito", 409);
    if (session) {
      const identity = this.identify(session);
      if (!identity || identity.mustChangePassword) return own("unauthorized", 401);
    }
    const previous = this.job();
    if (!previous) return own("cabinet_not_found", 404);
    if (["queued", "running"].includes(previous.status))
      return { cabinet: this.summary(), replayed: true };
    if (previous.updatedAt && Date.now() - Date.parse(previous.updatedAt) < 60_000) {
      return { cabinet: this.summary(), replayed: true };
    }
    const nextAt = Date.now() + 250;
    this.storeJob({
      ...previous,
      mode: "refresh",
      status: "queued",
      phase: "profile",
      page: 0,
      steps: 0,
      attempts: 0,
      error: null,
      unavailable: {},
      nextAt,
      partial: false,
      autoAt: null,
      chatId: "",
      pageGaps: false,
      fingerprints: [],
      messageResume: null,
      messageCompleteHead: null,
      legacyCompleteMessages:
        previous.legacyCompleteMessages ?? previous.coverage?.messages?.complete ?? false,
    });
    await this.ctx.storage.setAlarm(nextAt);
    return { cabinet: this.summary(), replayed: false };
  }
  summaryItem(id) {
    const row = this.one("SELECT value FROM items WHERE kind='summary' AND parent='' AND id=?", id);
    return row ? JSON.parse(row.value) : null;
  }
  async tutorProfile(token, patch) {
    const identity = this.identify(token);
    if (!identity || identity.mustChangePassword) return own("unauthorized", 401);
    const legacy = await savedLegacyTutorProfile(this.env, identity.workspaceId);
    if (!this.identify(token)) return own("unauthorized", 401);
    let saved = this.summaryItem("tutor-profile");
    if (patch) {
      saved = {
        fields: { ...saved?.fields, ...patch },
        updatedAt: Math.max(Date.now(), (saved?.updatedAt ?? 0) + 1),
      };
      this.storeSummaryItem("tutor-profile", saved);
    }
    return { profile: projectTutorProfile(legacy, saved) };
  }
  async aiSettings(token, patch) {
    const identity = this.identify(token);
    if (!identity || identity.mustChangePassword) return own("unauthorized", 401);
    const [historical, legacyProfile] = await Promise.all([
      readVerifiedAiHistory(this.env, identity.workspaceId).catch(() => null),
      savedLegacyTutorProfile(this.env, identity.workspaceId),
    ]);
    if (!this.identify(token)) return own("unauthorized", 401);
    // Re-read after the asynchronous lookup so patches on separate fields compose.
    const stored = this.summaryItem("ai-settings");
    const defaults = initialCabinetAiSettings(
      this.summaryItem("profile"),
      stored ? null : historical,
    );
    const settings = { ...defaults, ...stored, ...patch };
    if (patch) this.storeSummaryItem("ai-settings", settings);
    return {
      settings,
      models: managedAiModels,
      profileContext: confirmedProfileContext(
        projectTutorProfile(legacyProfile, this.summaryItem("tutor-profile")).fields,
      ),
      ...(historical && stored && settings.source !== "verified-history" ? { historical } : {}),
    };
  }
  messengerImage(token, key) {
    const identity = this.identify(token);
    if (!identity || identity.mustChangePassword) return null;
    const projection = projectMessengerMedia(
      this.records("chats"),
      this.records("ads").map((a) => a.id),
      this.connection(identity.workspaceId)?.userId,
    );
    return projection.assets.get(key) || null;
  }
  ownedFeedImage(token, key) {
    const identity = this.identify(token);
    if (!identity || identity.mustChangePassword) return null;
    const asset = this.summaryItem("media")?.feedAssets?.find((a) => a.key === key);
    if (
      asset?.accountId !== identity.workspaceId ||
      !this.one("SELECT id FROM items WHERE kind='ads' AND parent='' AND id=?", asset.adId)
    )
      return null;
    return asset;
  }
  async canReadMedia(token, key) {
    const identity = this.identify(token);
    return Boolean(
      identity?.workspaceId === "6c974a5d5326" &&
      !identity.mustChangePassword &&
      this.summaryItem("media")?.keys?.includes(key),
    );
  }
  async retry() {
    if (this.sandbox()) return own("sandbox_has_no_avito", 409);
    const job = this.job();
    if (!job) return own("cabinet_not_found", 404);
    if (job.status !== "failed") return { cabinet: this.summary(), replayed: true };
    job.attempts = 0;
    job.nextAt = Date.now() + 250;
    job.status = "queued";
    this.storeJob(job);
    await this.ctx.storage.setAlarm(job.nextAt);
    return { cabinet: this.summary(), replayed: false };
  }
  async credentials(id) {
    if (this.sandbox()) throw new Error("sandbox_has_no_avito");
    if (this.env.CABINET_SOURCE_MODE === "synthetic") return {};
    const managed = this.env.CABINET_TASKS_PROJECTS && (await activeTrackerProjects(this.env));
    const assigned = managed?.some((project) => project.accountId === id && project.manager);
    if (managed && !assigned) throw new Error("connection_unavailable");
    const row = this.one("SELECT encrypted FROM connection WHERE id=?", id);
    if (row?.encrypted) return protectCredentials(this.env, row.encrypted, id, true);
    const allowed = allowedLegacyAccounts(this.env);
    if (allowed && !allowed.includes(id)) {
      const permitted =
        this.connection(id)?.source === "tracker" &&
        this.env.CABINET_TASKS_OWNER_ACTIVATION === "enabled" &&
        assigned;
      if (!permitted) throw new Error("connection_unavailable");
    }
    const account = await this.env.CABINET_LEGACY_ACCOUNTS?.get(`account:${id}`, "json");
    if (
      account?.id === id &&
      String(account.userId) === this.connection(id)?.userId &&
      account.clientId &&
      account.clientSecret
    )
      return account;
    throw new Error("connection_unavailable");
  }
  async token(id) {
    if (!this.cachedToken || this.cachedToken.expires <= Date.now())
      this.cachedToken = await getToken(
        this.env,
        await this.credentials(id),
        this.connection(id).userId,
      );
    return this.cachedToken;
  }
  pendingChats(after = "", count = false) {
    const query = `FROM items c
       WHERE c.kind='chats' AND c.parent='' AND c.id>?
       AND NOT EXISTS (
         SELECT 1 FROM items marker
         WHERE marker.kind='message-coverage' AND marker.parent='' AND marker.id=c.id
         AND json_extract(marker.value,'$.lastMessageId') IS json_extract(c.value,'$.lastMessageId')
         AND json_extract(marker.value,'$.lastAt') IS json_extract(c.value,'$.lastAt')
       )`;
    return count
      ? this.one(`SELECT COUNT(*) AS total ${query}`, after)?.total || 0
      : this.one(`SELECT c.id ${query} ORDER BY c.id LIMIT 1`, after)?.id || "";
  }
  finishMessages(job) {
    const total =
      this.one("SELECT COUNT(*) AS total FROM items WHERE kind='chats' AND parent=''")?.total || 0;
    const completeChats = total - this.pendingChats("", true);
    const complete = job.coverage?.chats?.complete === true && completeChats === total;
    job.coverage = { ...job.coverage, messages: { complete, processed: completeChats, total } };
    if (!complete) job.partial = true;
    job.legacyCompleteMessages = false;
    job.phase = "done";
  }
  savedMessageEdges(chatId) {
    const count =
      this.one("SELECT COUNT(*) AS total FROM items WHERE kind='messages' AND parent=?", chatId)
        ?.total || 0;
    if (!count) return null;
    const head = this.one(
      `SELECT id FROM items WHERE kind='messages' AND parent=?
      ORDER BY json_extract(value,'$.at') DESC,id DESC LIMIT 1`,
      chatId,
    )?.id;
    const tail = this.one(
      `SELECT id FROM items WHERE kind='messages' AND parent=?
      ORDER BY json_extract(value,'$.at'),id LIMIT 1`,
      chatId,
    )?.id;
    return { count, head, tail };
  }
  continueMessage(job, batch) {
    if (job.pageGaps) return batch.more ? { page: job.page + 1, resume: null } : null;
    const marker = this.one(
      "SELECT value FROM items WHERE kind='message-coverage' AND parent='' AND id=?",
      job.chatId,
    );
    const stored = marker && JSON.parse(marker.value);
    const saved = !stored && job.page === 0 ? this.savedMessageEdges(job.chatId) : null;
    const completeHead =
      stored?.lastMessageId ||
      (job.legacyCompleteMessages ? job.messageCompleteHead || saved?.head : null);
    if (job.legacyCompleteMessages) job.messageCompleteHead = completeHead;
    return messageContinuation({
      page: job.page,
      items: batch.items,
      pageSize: PAGE_SIZE,
      resume: job.messageResume,
      saved,
      completeHead,
      more: batch.more,
    });
  }
  async alarm() {
    if (!this.isActive() || this.sandbox()) return;
    const job = this.job();
    if (!job) return;
    if (!["queued", "running"].includes(job.status)) {
      if (!job.autoAt) return;
      if (job.autoAt > Date.now()) {
        await this.ctx.storage.setAlarm(job.autoAt);
        return;
      }
      await this.refresh();
      return;
    }
    if (job.nextAt > Date.now()) {
      await this.ctx.storage.setAlarm(job.nextAt);
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + 60000);
    job.status = "running";
    job.updatedAt = nowIso();
    this.storeJob(job);
    try {
      const limiter = this.env.CABINET_READ_LIMIT;
      if (this.env.CABINET_SOURCE_MODE !== "synthetic" && !limiter)
        throw new Error("source_limiter_missing");
      let withinLimit = true;
      if (limiter) {
        try {
          withinLimit = (await limiter.limit({ key: "account-import" })).success;
        } catch {
          throw new Error("source_limiter_unavailable");
        }
      }
      if (!withinLimit) {
        job.nextAt = Date.now() + 60_000;
        job.error = "cantor_rate_limit";
        this.storeJob(job);
        await this.ctx.storage.setAlarm(job.nextAt);
        return;
      }
      const phase = job.phase;
      const userId = this.connection(job.id).userId;
      const token = ["media", "autoload"].includes(phase) ? null : await this.token(job.id);
      if (phase === "profile") {
        const value = await checkConnection(this.env, token, userId);
        this.storeSummaryItem(phase, value);
        job.phase = "ads";
      } else if (readSections.includes(phase)) {
        const value = await this.readSummarySection(phase, token, userId, job.id);
        if (phase === "media" && value) {
          const { descriptions, ...media } = value;
          this.ctx.storage.transactionSync(() => {
            this.storeSummaryItem("media", media);
            for (const row of descriptions) {
              this.sql.exec(
                "INSERT OR REPLACE INTO items VALUES ('ad-text','',?,?)",
                row.id,
                encode(row),
              );
            }
          });
        } else if (phase === "autoload") {
          const { descriptions, ...feed } = value ?? {};
          this.ctx.storage.transactionSync(() => {
            this.storeSummaryItem(phase, value ? feed : null);
            if (!value || feed.enabled === false || descriptions) {
              this.sql.exec("DELETE FROM items WHERE kind='ad-feed-text' AND parent=''");
              for (const row of descriptions ?? [])
                this.sql.exec(
                  "INSERT INTO items VALUES ('ad-feed-text','',?,?)",
                  row.id,
                  encode(row),
                );
            }
          });
        } else if (value) this.storeSummaryItem(phase, value);
        if (phase === "stats") {
          const processed = value.accountDaily.length;
          const total =
            1 +
            (Date.parse(value.defaultPeriod.to) - Date.parse(value.defaultPeriod.from)) / 86400000;
          job.coverage = {
            ...job.coverage,
            stats: { complete: processed === total, processed, total },
          };
          if (processed !== total) job.partial = true;
        }
        this.advanceSummary(job);
      } else {
        const batch = await readPage(
          this.env,
          token,
          userId,
          job.phase,
          job.page,
          job.chatId,
          this.summaryItem("profile")?.profileUrl,
        );
        this.ctx.storage.transactionSync(() => {
          const parent = job.phase === "messages" ? job.chatId : "";
          const fingerprint = batch.items.map(({ id }) => id).join(",");
          const fingerprints = job.fingerprints || [];
          const previousPage = job.page;
          const repeated = job.page > 0 && fingerprint && fingerprints.includes(fingerprint);
          job.pageGaps ||= Boolean(repeated || batch.skipped);
          const nextMessage = parent && !repeated ? this.continueMessage(job, batch) : null;
          for (const entry of batch.items) {
            this.sql.exec(
              "INSERT INTO items VALUES (?,?,?,?) ON CONFLICT(kind,parent,id) DO UPDATE SET value=excluded.value",
              job.phase,
              parent,
              entry.id,
              encode(entry),
            );
          }
          if (parent) {
            job.messageResume = nextMessage?.resume ?? null;
            if (nextMessage) job.page = nextMessage.page;
            else this.advance(job, { more: false });
          } else this.advance(job, repeated ? { more: false } : batch);
          job.fingerprints =
            job.page > previousPage ? [...fingerprints.slice(-7), fingerprint] : [];
        });
      }
      if (phase !== "media") job.observed = { ...job.observed, [phase]: nowIso() };
      if (job.unavailable && phase !== "messages") delete job.unavailable[phase];
      job.steps++;
      job.attempts = 0;
      job.error = null;
      job.status = job.phase === "done" ? (job.partial ? "partial" : "ready") : "running";
      const wait = ["ad-metrics", "metrics-week", "metrics-yesterday"].includes(job.phase)
        ? 65_000
        : job.steps % IMPORT_STEPS_PER_BATCH === 0
          ? 60_000
          : 3_000;
      job.nextAt = job.phase === "done" ? null : Date.now() + wait;
    } catch (error) {
      if ([401, 403].includes(error.status)) this.cachedToken = null;
      job.attempts++;
      const message = String(error.message);
      job.error =
        /^avito_http_\d{3}$/.test(message) ||
        [
          "avito_account_mismatch",
          "connection_unavailable",
          "source_not_configured",
          "source_limiter_missing",
          "unexpected_source_response",
          "source_limiter_unavailable",
          "avito_token_transport",
          "avito_read_transport",
          "avito_token_response_invalid",
          "source_response_too_large",
          "source_token_invalid",
          "feed_inventory_incomplete",
          "feed_connection_ambiguous",
        ].includes(message)
          ? message
          : "source_unavailable";
      const numericDelay = Number(error.retryAfter) * 1000;
      const retryAfter = numericDelay || Date.parse(error.retryAfter) - Date.now() || 0;
      const delay = Math.min(3600000, Math.max(retryAfter, 10000 * 2 ** (job.attempts - 1)));
      const terminal = job.attempts >= 5 || job.error === "avito_account_mismatch";
      if (terminal && [...readSections, "ads", "chats", "messages"].includes(job.phase)) {
        job.partial = true;
        const skipped = job.phase;
        const errors = { ...job.unavailable, [skipped]: job.error };
        job.unavailable = errors;
        job.attempts = 0;
        if (readSections.includes(skipped)) {
          if (skipped === "stats") {
            job.coverage = { ...job.coverage, stats: { complete: false } };
          }
          this.advanceSummary(job);
        } else {
          job.pageGaps = true;
          this.advance(job, { more: false });
          job.fingerprints = [];
        }
        job.status = job.phase === "done" ? "partial" : "running";
        job.nextAt = job.phase === "done" ? null : Date.now() + delay;
      } else {
        job.status = terminal ? "failed" : "running";
        job.nextAt = terminal ? null : Date.now() + delay;
      }
    }
    job.updatedAt = nowIso();
    this.storeJob(job);
    if (job.nextAt) await this.ctx.storage.setAlarm(job.nextAt);
    else if (
      this.env.CABINET_SOURCE_MODE === "avito" &&
      !["connection_unavailable", "avito_account_mismatch"].includes(job.error)
    ) {
      job.autoAt = Date.now() + refreshInterval;
      this.storeJob(job);
      await this.ctx.storage.setAlarm(job.autoAt);
    } else await this.ctx.storage.deleteAlarm();
  }
  storeSummaryItem(section, value) {
    this.sql.exec("INSERT OR REPLACE INTO items VALUES ('summary','',?,?)", section, encode(value));
  }
  async readSummarySection(phase, token, userId, accountId) {
    if (phase === "stats") return readStatistics(this.env, token, userId);
    if (phase === "balance") return readBalance(this.env, token, userId);
    if (phase === "advance") return readAdvance(this.env, token);
    if (phase === "autoload")
      return readLinkedFeed(
        this.env.CABINET_LEGACY_ACCOUNTS,
        accountId,
        this.records("ads").map(({ id }) => id),
        this.summaryItem("autoload-mapping"),
      );
    const ads = this.rows("SELECT id FROM items WHERE kind='ads' AND parent=''").map(
      ({ id }) => id,
    );
    if (["ad-metrics", "metrics-week", "metrics-yesterday"].includes(phase)) {
      const now = Date.now();
      const days =
        phase === "metrics-week"
          ? 7
          : phase === "metrics-yesterday"
            ? 1
            : Math.max(1, new Date(now + 3 * 3600000).getUTCDate() - 1);
      return readListingStatistics(this.env, token, userId, ads, now, days);
    }
    const historical = await historicalDobryninaMedia(this.env, accountId, ads, digest);
    const feed = await readOwnedFeedMedia(
      this.env.CABINET_LEGACY_ACCOUNTS,
      accountId,
      ads,
      this.summaryItem("autoload-mapping"),
    );
    if (!historical && !feed) return null;
    const adPhotos = { ...historical?.adPhotos };
    const feedPhotoCoverage = {};
    for (const [id, photos] of Object.entries(feed?.adPhotos || {})) {
      if (photos.length < (adPhotos[id]?.length || 0)) continue;
      adPhotos[id] = photos;
      feedPhotoCoverage[id] = feed.photoCoverage[id];
    }
    return {
      ...historical,
      descriptions: historical?.descriptions || [],
      adPhotos,
      feedAssets: (feed?.assets || []).filter(({ adId }) => feedPhotoCoverage[adId]),
      feedPhotoCoverage,
      feedCoverage: feed?.coverage,
    };
  }
  advanceSummary(job) {
    const next = readSections[readSections.indexOf(job.phase) + 1];
    if (next) job.phase = next;
    else this.finishSummary(job);
  }
  advance(job, batch) {
    if (batch.more) {
      job.page++;
      return;
    }
    const phase = job.phase;
    const complete = !job.pageGaps;
    if (!complete) job.partial = true;
    if (phase === "ads" || phase === "chats") {
      job.coverage = { ...job.coverage, [phase]: { complete, pages: job.page + 1 } };
    } else if (complete) {
      const row = this.one(
        "SELECT value FROM items WHERE kind='chats' AND parent='' AND id=?",
        job.chatId,
      );
      if (row) {
        const { lastAt, lastMessageId } = JSON.parse(row.value);
        if (
          !lastMessageId ||
          this.one(
            "SELECT id FROM items WHERE kind='messages' AND parent=? AND id=?",
            job.chatId,
            lastMessageId,
          )
        ) {
          this.sql.exec(
            "INSERT OR REPLACE INTO items VALUES ('message-coverage','',?,?)",
            job.chatId,
            encode({ lastAt, lastMessageId }),
          );
        } else job.partial = true;
      }
    }
    job.page = 0;
    job.pageGaps = false;
    if (phase === "ads") job.phase = "chats";
    else if (phase === "chats") job.phase = "stats";
    else {
      job.messageResume = null;
      job.messageCompleteHead = null;
      job.chatId = this.pendingChats(job.chatId);
      if (!job.chatId) this.finishMessages(job);
    }
  }
  finishSummary(job) {
    job.chatId = this.pendingChats();
    if (job.chatId) job.phase = "messages";
    else this.finishMessages(job);
  }
  async createAccessLink(name) {
    if (!this.job()) return own("cabinet_not_found", 404);
    const token = random();
    const hash = await digest(token);
    const link = { id: random(12), name, createdAt: Date.now(), revokedAt: null };
    this.sql.exec(
      "INSERT INTO access_links VALUES (?,?,?,?,NULL)",
      link.id,
      name,
      hash,
      link.createdAt,
    );
    return { link, token };
  }
  async changeAccessLink(id, action) {
    if (typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id))
      return own("access_link_not_found", 404);
    const token = action === "reissue" ? random() : null;
    const hash = token ? await digest(token) : null;
    return this.ctx.storage.transactionSync(() => {
      const row = this.one("SELECT name,created_at,revoked_at FROM access_links WHERE id=?", id);
      if (!row) return own("access_link_not_found", 404);
      const revokedAt = token ? null : (row.revoked_at ?? Date.now());
      if (hash)
        this.sql.exec("UPDATE access_links SET hash=?,revoked_at=NULL WHERE id=?", hash, id);
      else this.sql.exec("UPDATE access_links SET revoked_at=? WHERE id=?", revokedAt, id);
      this.sql.exec("DELETE FROM access_sessions WHERE link_id=?", id);
      return {
        link: { id, name: row.name, createdAt: row.created_at, revokedAt },
        ...(token ? { token } : {}),
      };
    });
  }
  accessIdentity(link) {
    if (!link || link.revoked_at) return null;
    return {
      role: "tester",
      workspaceId: this.job().id,
      employeeId: link.id,
      name: link.name,
      ...(this.sandbox() ? { sandbox: true } : {}),
      mustChangePassword: false,
    };
  }
  async exchangeAccessLink(hash) {
    const token = random();
    const sessionHash = await digest(token);
    const link = this.one("SELECT id,name,revoked_at FROM access_links WHERE hash=?", hash);
    const identity = this.accessIdentity(link);
    if (!identity) return null;
    this.sql.exec("DELETE FROM access_sessions WHERE expiry<=?", Date.now());
    this.sql.exec(
      "INSERT INTO access_sessions VALUES (?,?,?)",
      sessionHash,
      link.id,
      Date.now() + 12 * hour,
    );
    return { token, identity };
  }
  employee(id) {
    return this.one("SELECT * FROM employees WHERE id=?", id);
  }
  async createEmployee(name, login) {
    if (!this.job()) return own("cabinet_not_found", 404);
    if (this.one("SELECT id FROM employees WHERE login=?", login))
      return own("employee_exists", 409);
    const secret = await newPassword(this.env);
    const id = random(12);
    if (this.one("SELECT id FROM employees WHERE login=?", login))
      return own("employee_exists", 409);
    this.sql.exec(
      "INSERT INTO employees VALUES (?,?,?,?,?,?,NULL)",
      id,
      login,
      name,
      secret.salt,
      secret.verifier,
      Date.now() + 24 * hour,
    );
    return { employee: expose(this.employee(id)), temporaryPassword: secret.password };
  }
  async changeEmployee(id, action) {
    if (typeof id !== "string" || !this.employee(id)) return own("employee_not_found", 404);
    const secret = action === "reset" ? await newPassword(this.env) : null;
    this.ctx.storage.transactionSync(() => {
      if (secret)
        this.sql.exec(
          "UPDATE employees SET salt=?,verifier=?,temporary_until=?,revoked_at=NULL WHERE id=?",
          secret.salt,
          secret.verifier,
          Date.now() + 24 * hour,
          id,
        );
      else this.sql.exec("UPDATE employees SET revoked_at=? WHERE id=?", Date.now(), id);
      this.sql.exec("DELETE FROM sessions WHERE employee_id=?", id);
    });
    return {
      employee: expose(this.employee(id)),
      ...(secret ? { temporaryPassword: secret.password } : {}),
    };
  }
  identity(employee) {
    if (
      !employee ||
      employee.revoked_at ||
      (employee.temporary_until && employee.temporary_until < Date.now())
    )
      return null;
    return {
      role: "tester",
      workspaceId: this.job().id,
      employeeId: employee.id,
      login: employee.login,
      name: employee.name,
      ...(this.sandbox() ? { sandbox: true } : {}),
      mustChangePassword: Boolean(employee.temporary_until),
    };
  }
  identify(token) {
    if (!this.isActive()) return null;
    const staff = this.one(
      "SELECT staff_id,name FROM staff_delegations WHERE token=? AND expiry>?",
      token,
      Date.now(),
    );
    if (staff)
      return {
        role: "tester",
        workspaceId: this.job().id,
        employeeId: staff.staff_id,
        name: staff.name,
        mustChangePassword: false,
        staff: true,
        ...(this.sandbox() ? { sandbox: true } : {}),
      };
    const access = this.one(
      "SELECT access_links.id,access_links.name,access_links.revoked_at FROM access_sessions JOIN access_links ON access_sessions.link_id=access_links.id WHERE token=? AND expiry>?",
      token,
      Date.now(),
    );
    if (access && this.env.CABINET_SOURCE_MODE === "synthetic") return this.accessIdentity(access);
    const employee = this.one(
      "SELECT employees.* FROM sessions JOIN employees ON employee_id=employees.id WHERE token=? AND expiry>?",
      token,
      Date.now(),
    );
    return this.identity(employee);
  }
  async login(login, password, staffId = null) {
    const candidate = this.one("SELECT * FROM employees WHERE login=?", login);
    const actual = await verifier(
      this.env,
      password,
      candidate?.salt || "unknown-employee-timing-salt",
      Boolean(candidate && !candidate.verifier.startsWith(passwordVersion)),
    );
    const token = random();
    const hash = await digest(token);
    const current = candidate && this.employee(candidate.id);
    if (!this.isActive() || !current || !equal(actual, current.verifier)) return null;
    if (staffId) {
      if (staffId !== current.id) return null;
      const grant = this.staff({ action: "telegram", staffId, sessionHash: hash });
      return grant ? { token, grant } : null;
    }
    const identity = this.identity(current);
    if (!identity) return null;
    this.sql.exec("DELETE FROM sessions WHERE expiry<=?", Date.now());
    this.sql.exec("INSERT INTO sessions VALUES (?,?,?)", hash, current.id, Date.now() + 12 * hour);
    return { token, identity };
  }
  logout(token) {
    this.sql.exec("DELETE FROM staff_delegations WHERE token=?", token);
    this.sql.exec("DELETE FROM access_sessions WHERE token=?", token);
    this.sql.exec("DELETE FROM sessions WHERE token=?", token);
  }
  async changePassword(oldToken, password) {
    const identity = this.identify(oldToken);
    if (!identity?.mustChangePassword) return null;
    const employee = this.employee(identity.employeeId);
    if (
      equal(
        await verifier(
          this.env,
          password,
          employee.salt,
          !employee.verifier.startsWith(passwordVersion),
        ),
        employee.verifier,
      )
    )
      return null;
    const secret = await newPassword(this.env, password);
    const token = random();
    const hash = await digest(token);
    if (!this.identify(oldToken)?.mustChangePassword) return null;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "UPDATE employees SET salt=?,verifier=?,temporary_until=NULL WHERE id=?",
        secret.salt,
        secret.verifier,
        employee.id,
      );
      this.sql.exec("DELETE FROM sessions WHERE employee_id=?", employee.id);
      this.sql.exec(
        "INSERT INTO sessions VALUES (?,?,?)",
        hash,
        employee.id,
        Date.now() + 12 * hour,
      );
    });
    return { token, identity: this.identity(this.employee(employee.id)) };
  }
  records(kind, parent = "") {
    return this.rows("SELECT value FROM items WHERE kind=? AND parent=?", kind, parent).map(
      ({ value }) => JSON.parse(value),
    );
  }
  async bootstrap(token) {
    const identity = this.identify(token);
    if (!identity) return own("unauthorized", 401);
    if (identity.mustChangePassword) return own("password_change_required", 403);
    const legacyProfile = await savedLegacyTutorProfile(this.env, identity.workspaceId);
    if (!this.identify(token)) return own("unauthorized", 401);
    const job = this.job();
    const ads = this.records("ads");
    const tutorProfile = projectTutorProfile(legacyProfile, this.summaryItem("tutor-profile"));
    const portrait = this.portraitInfo();
    const publishedAds = projectPublishedTutorAds(ads, job.observed?.ads);
    const historicalText = new Map(this.records("ad-text").map(({ id, text }) => [id, text]));
    const linkedText = new Map(this.records("ad-feed-text").map((row) => [row.id, row]));
    const summary = Object.fromEntries(
      this.rows("SELECT id,value FROM items WHERE kind='summary'").map(({ id, value }) => [
        id,
        JSON.parse(value),
      ]),
    );
    const hasHistoricalMedia = Boolean(summary.media?.keys?.length || summary.media?.avatarUrl);
    const messengerMedia = projectMessengerMedia(
      this.records("chats"),
      ads.map((a) => a.id),
      this.connection(job.id).userId,
    );
    return {
      ...summary.stats,
      balance: summary.balance,
      feed: summary.autoload || undefined,
      adMetrics: summary["ad-metrics"] || undefined,
      periods: [summary["metrics-week"], summary["metrics-yesterday"]].filter(Boolean),
      workspaceId: job.id,
      ...(this.sandbox() ? { sandbox: true } : {}),
      tutor: this.connection(job.id).name,
      tutorAvatarUrl: portrait
        ? `/api/cabinet/media?key=${portrait.key}`
        : messengerMedia.avatar
          ? `/api/cabinet/media?key=${messengerMedia.avatar.key}`
          : summary.media?.avatarUrl,
      tutorProfile,
      profileFacts: {
        confirmed: summary.profile || null,
        catalog: publishedAds,
        suggestions: publishedAds.examples.map(({ title }) => title),
      },
      liveMoney: {
        wallet: summary.balance
          ? {
              realRub: summary.balance.real,
              bonusRub: summary.balance.bonus,
              observedAt: job.observed?.balance,
            }
          : null,
        advance: summary.advance
          ? { rub: summary.advance.rub, observedAt: job.observed?.advance }
          : null,
        days: summary.stats?.accountDaily?.slice(-14) || [],
        coverage: { complete: summary.stats?.accountDaily?.length >= 14 },
      },
      mediaCoverage: {
        source: summary.media?.feedAssets?.length
          ? "owned-feed"
          : messengerMedia.assets.size
            ? hasHistoricalMedia
              ? "mixed"
              : "official-messenger"
            : hasHistoricalMedia
              ? "historical"
              : "unavailable",
        ownedFeed: summary.media?.feedCoverage,
        avatarSource: portrait
          ? "owner-confirmed"
          : messengerMedia.avatar
            ? "official-messenger"
            : summary.media?.avatarUrl
              ? "historical"
              : "unavailable",
        thumbnailAds: Object.keys(messengerMedia.thumbs).length,
        galleryComplete: false,
        observedAt:
          portrait?.uploadedAt ||
          messengerMedia.avatar?.observedAt ||
          Object.values(messengerMedia.thumbs)[0]?.observedAt ||
          summary.media?.observedAt,
      },
      subject: tutorProfile.fields.subject,
      readAt: job.updatedAt,
      catalogAt: job.observed?.ads ? Date.parse(job.observed.ads) : null,
      chatsAt: job.observed?.chats ? Date.parse(job.observed.chats) : null,
      ads: ads.map((ad) => ({
        ...ad,
        description:
          ad.description || linkedText.get(ad.id)?.text || historicalText.get(ad.id) || null,
        descriptionCoverage: ad.description
          ? { source: "official" }
          : linkedText.has(ad.id)
            ? { source: "linked-feed", observedAt: linkedText.get(ad.id).observedAt }
            : historicalText.has(ad.id)
              ? { source: "historical" }
              : { source: "unavailable" },
        photos: summary.media?.adPhotos?.[ad.id]?.length
          ? summary.media.adPhotos[ad.id]
          : messengerMedia.thumbs[ad.id]
            ? [`/api/cabinet/media?key=${messengerMedia.thumbs[ad.id].key}`]
            : [],
        photoCoverage:
          summary.media?.feedPhotoCoverage?.[ad.id] ||
          (summary.media?.adPhotos?.[ad.id]?.length
            ? { kind: "historical-gallery", complete: false }
            : messengerMedia.thumbs[ad.id]
              ? {
                  kind: "messenger-thumbnail",
                  complete: false,
                  reportedCount: messengerMedia.thumbs[ad.id].reportedCount,
                  observedAt: messengerMedia.thumbs[ad.id].observedAt,
                }
              : { kind: "unavailable", complete: false }),
      })),
      chats: this.records("chats")
        .map(({ ownedMedia, ...chat }) => chat)
        .sort((a, b) => b.lastAt - a.lastAt),
      daily: [],
      importStatus: this.summary(),
    };
  }
  chat(token, id) {
    const identity = this.identify(token);
    if (!identity) return own("unauthorized", 401);
    if (identity.mustChangePassword) return own("password_change_required", 403);
    if (
      typeof id !== "string" ||
      !this.one("SELECT id FROM items WHERE kind='chats' AND parent='' AND id=?", id)
    )
      return own("not_found", 404);
    return { messages: this.records("messages", id).sort((a, b) => a.at - b.at) };
  }
}
