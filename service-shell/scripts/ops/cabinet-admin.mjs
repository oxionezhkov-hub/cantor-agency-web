import { telegramAdmin, telegramLogin } from "./cabinet-telegram.mjs";
import { cabinetLogin } from "./cabinet-login.mjs";
import { readCabinetPortrait } from "./cabinet-portrait.mjs";
import { cabinetProfilePatch } from "./cabinet-tutor-context.mjs";
import { fetchOwnedFeedImage } from "./cabinet-owned-feed-media.mjs";
import { fetchOwnedAvitoImage } from "./cabinet-messenger-media.mjs";
import { aiManager } from "./ai-manager.mjs";
import { normalizeCabinetAiSettings } from "./cabinet-ai-settings.mjs";
import { activeTrackerProjects, trackerAssignees, trackerProjects } from "./tracker-inventory.mjs";
import { checklistCommand } from "./owner-checklist.mjs";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (value) => Uint8Array.from(value.match(/../g), (byte) => parseInt(byte, 16));
export const random = (length = 32) => hex(crypto.getRandomValues(new Uint8Array(length)));
export const digest = async (value) =>
  hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
export const accountId = (value) => /^[a-f0-9]{12}$/.test(value || "");
export const employeeLogin = (value) => /^[a-z0-9][a-z0-9_.@-]{2,79}$/.test(value || "");
export const publicHeaders = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
};
export const result = (body, status = 200, extra = {}) =>
  Response.json(body, { status, headers: { ...publicHeaders, ...extra } });
export const fail = (error, status = 400, extra = {}) => result({ error }, status, extra);
export function equal(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
export async function ownerSignature(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
export const cookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
export const cookieValue = (request, name) =>
  request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1] || "";
const cabinet = (env, id) => env.CABINET_ADMIN.getByName(`cabinet:${id}`);
export const directory = (env) => env.CABINET_ADMIN.getByName("directory");
const sessionParts = (request) =>
  cookieValue(request, "cantor_test_session").match(/^([a-f0-9]{12})\.([a-f0-9]{64})$/);
const staffCookie = "cantor_staff_v2";
const staffRaw = (request) => cookieValue(request, staffCookie);
const validToken = (token) => typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
export function hasCabinetSession(request) {
  return Boolean(sessionParts(request) || staffRaw(request));
}
async function staffSession(request, env) {
  const raw = staffRaw(request);
  if (!env.CABINET_ADMIN || !validToken(raw)) return null;
  const hash = await digest(raw);
  const grant = await directory(env).staff({ action: "session", hash });
  return grant ? { grant, hash } : null;
}
async function staffScope(env, grant, targetId) {
  if (grant.cabinetScope === "none") return [];
  const [inventory, current] = await Promise.all([
    directory(env).connections(),
    activeTrackerProjects(env).catch(() => []),
  ]);
  const sandboxes = inventory
    .filter(
      ({ source, assignedStaffIds }) =>
        source === "sandbox" &&
        (grant.cabinetScope === "all" || assignedStaffIds?.includes(grant.id)),
    )
    .map(({ id, name }) => ({ id, name, sandbox: true }));
  const projects = current.filter(({ accountId }) => accountId);
  const live = projects
    .filter(
      (project) =>
        project.managerId &&
        projects.filter(({ accountId }) => accountId === project.accountId).length === 1 &&
        (grant.cabinetScope === "all" || project.managerId === grant.trackerAssigneeId),
    )
    .map(({ accountId: id, name }) => ({ id, name }));
  const entries = [...live, ...sandboxes].filter((entry) => !targetId || entry.id === targetId);
  const enabled = await Promise.all(entries.map((entry) => cabinet(env, entry.id).isActive()));
  return entries.filter((_, index) => enabled[index]);
}
const delegation = (hash, workspaceId) => digest(`staff-delegation:${hash}:${workspaceId}`);
async function cabinetSession(request, env) {
  if (!env.CABINET_ADMIN) return null;
  if (staffRaw(request)) {
    const session = await staffSession(request, env);
    const id = session?.grant.activeCabinetId;
    if (!id || !(await staffScope(env, session.grant, id)).length) return null;
    return {
      stub: cabinet(env, id),
      token: await delegation(session.hash, id),
      workspaceId: id,
      staff: true,
    };
  }
  const parts = sessionParts(request);
  return parts
    ? { stub: cabinet(env, parts[1]), token: await digest(parts[2]), workspaceId: parts[1] }
    : null;
}
async function ownerAuthorized(request, env) {
  return (await telegramAdmin(request, env))?.role === "owner";
}
export async function cabinetIdentity(request, env) {
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/admin/")) {
    const session = await telegramAdmin(request, env);
    if (session?.role === "owner") return { role: "owner" };
    return session?.grant.admin
      ? {
          role: "staff",
          admin: true,
          workspaceIds: (await staffScope(env, session.grant)).map(({ id }) => id),
        }
      : null;
  }
  const access = await cabinetSession(request, env);
  if (!access) return null;
  const identity = await access.stub.identify(access.token);
  return identity ? { ...identity, sessionId: access.token } : null;
}
async function readBody(request, maxBytes = 8192) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let body = "";
  let size = 0;
  const stream = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        body += stream.decode();
        break;
      }
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      body += stream.decode(chunk.value, { stream: true });
    }
    const value = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }
}
function requestAllowed(request, url) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return (
    (!origin || origin === url.origin) &&
    (!fetchSite || fetchSite === "same-origin" || fetchSite === "none")
  );
}
async function limited(env, scope, request) {
  if (!env.CABINET_LOGIN_LIMIT) return env.CABINET_SOURCE_MODE !== "synthetic";
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return !(await env.CABINET_LOGIN_LIMIT.limit({ key: `${scope}:${ip}` })).success;
}
const privateAccount = (data) =>
  data && accountId(data.id) && /^\d{1,20}$/.test(String(data.userId))
    ? {
        id: data.id,
        userId: String(data.userId),
        name: String(data.name || data.id).slice(0, 120),
        source: "legacy",
        configured: Boolean(data.clientId && data.clientSecret),
      }
    : null;
export function allowedLegacyAccounts(env) {
  if (typeof env.CABINET_LEGACY_ACCOUNT_IDS !== "string") return null;
  return [
    ...new Set(
      env.CABINET_LEGACY_ACCOUNT_IDS.split(",")
        .map((id) => id.trim())
        .filter(accountId),
    ),
  ];
}
async function existingAccount(env, id, projects) {
  const allowed = allowedLegacyAccounts(env);
  const trackerProjects =
    projects ||
    ((allowed && !allowed.includes(id)) || env.CABINET_MANAGED_ONLY === "enabled"
      ? await activeTrackerProjects(env)
      : []);
  const linked = trackerProjects.filter((project) => project.accountId === id);
  const trackerOnly = Boolean(allowed && !allowed.includes(id));
  if (trackerOnly && !linked.length) return null;
  if (!env.CABINET_LEGACY_ACCOUNTS) {
    return syntheticAccounts(env).find((account) => account.id === id) || null;
  }
  const account = privateAccount(await env.CABINET_LEGACY_ACCOUNTS.get(`account:${id}`, "json"));
  if (!account || account.id !== id) return null;
  return {
    ...account,
    name: linked.length === 1 ? linked[0].name : account.name,
    projects: linked,
    manager: linked.length === 1 ? linked[0].manager : null,
    source: trackerOnly ? "tracker" : "legacy",
    activationAllowed:
      (!trackerOnly || env.CABINET_TASKS_OWNER_ACTIVATION === "enabled") &&
      (env.CABINET_MANAGED_ONLY !== "enabled" || linked.some((project) => project.manager)),
  };
}
function syntheticAccounts(env) {
  if (env.CABINET_SOURCE_MODE !== "synthetic") return [];
  return [
    {
      id: "000000000101",
      userId: "101",
      name: "Тестовый кабинет Авито",
      source: "synthetic",
      configured: true,
    },
    {
      id: "000000000102",
      userId: "102",
      name: "Второй тестовый кабинет",
      source: "synthetic",
      configured: true,
    },
  ];
}
async function inventory(env, cursor) {
  const local = await directory(env).connections();
  const allowed = allowedLegacyAccounts(env);
  const source =
    !allowed &&
    env.CABINET_LEGACY_ACCOUNTS &&
    (await env.CABINET_LEGACY_ACCOUNTS.list({ prefix: "account:", limit: 30, cursor }));
  const tracker = await trackerProjects(env);
  const projects = tracker.filter(({ inactive }) => !inactive);
  const trackIds = projects.flatMap(({ accountId }) => (accountId ? [accountId] : []));
  const idsToRead = new Set([
    ...(allowed || (source?.keys || []).map(({ name }) => name.slice(8))),
    ...trackIds,
  ]);
  const legacy = [];
  const keys = [...idsToRead];
  for (let i = 0; i < keys.length; i += 8) {
    legacy.push(
      ...(await Promise.all(keys.slice(i, i + 8).map((id) => existingAccount(env, id, projects)))),
    );
  }
  const ids = new Set(local.map((account) => account.id));
  const entries = [
    ...(cursor
      ? []
      : [...local, ...syntheticAccounts(env).filter((account) => !ids.has(account.id))]),
    ...legacy.filter((account) => account && !ids.has(account.id)),
  ].filter(
    (entry) =>
      entry.source === "sandbox" ||
      env.CABINET_MANAGED_ONLY !== "enabled" ||
      projects.some((project) => project.accountId === entry.id && project.manager),
  );
  const accounts = [];
  for (let i = 0; i < entries.length; i += 8) {
    accounts.push(
      ...(await Promise.all(
        entries.slice(i, i + 8).map(async (entry) => {
          const summary = await cabinet(env, entry.id).summary();
          return { ...entry, active: Boolean(summary?.active), cabinet: summary };
        }),
      )),
    );
  }
  const priority = ({ manager }) =>
    /^станислав(?:\s|$)/i.test(manager || "") ? 0 : manager ? 1 : 2;
  accounts.sort((a, b) => priority(a) - priority(b) || a.name.localeCompare(b.name, "ru"));
  const found = new Set(accounts.map((account) => account.id));
  const unlinkedProjects = projects
    .filter(({ manager }) => env.CABINET_MANAGED_ONLY !== "enabled" || manager)
    .filter(({ accountId }) => !accountId || !found.has(accountId))
    .map(({ projectId, name, accountId }) => ({
      projectId,
      name,
      status: accountId ? "missing_connection" : "unlinked",
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const archivedProjects = tracker
    .filter(({ inactive }) => inactive)
    .map(({ projectId, name, accountId }) => ({ projectId, name, linked: Boolean(accountId) }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return {
    accounts,
    unlinkedProjects,
    archivedProjects,
    cursor: source && !source.list_complete ? source.cursor : null,
  };
}
function connectionDraft(body) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const clientSecret = typeof body?.clientSecret === "string" ? body.clientSecret.trim() : "";
  if (
    !name ||
    name.length > 120 ||
    !/^\d{1,20}$/.test(userId) ||
    !clientId ||
    clientId.length > 512 ||
    !clientSecret ||
    clientSecret.length > 512
  )
    return null;
  return { name, userId, clientId, clientSecret };
}
export async function protectCredentials(env, value, aad, decrypt = false) {
  const secret = env.CABINET_CONNECTION_KEY;
  if (!/^[a-f0-9]{64}$/.test(secret || "")) throw new Error("connection_key_missing");
  const key = await crypto.subtle.importKey("raw", unhex(secret), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  if (decrypt) {
    const [iv, cipher] = value.split(".");
    const data = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unhex(iv), additionalData: encoder.encode(aad) },
      key,
      unhex(cipher),
    );
    return JSON.parse(decoder.decode(data));
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(aad) },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return `${hex(iv)}.${hex(cipher)}`;
}

async function staffPayload(env, grant, scope) {
  const candidates = scope ?? (await staffScope(env, grant));
  const active = await Promise.all(
    candidates.map(async (entry) => ((await cabinet(env, entry.id).summary()) ? entry : null)),
  );
  const cabinets = active.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return {
    staffId: grant.id,
    name: grant.name,
    admin: grant.admin,
    cabinetScope: grant.cabinetScope,
    cabinets,
    activeCabinetId: cabinets.some(({ id }) => id === grant.activeCabinetId)
      ? grant.activeCabinetId
      : null,
  };
}
async function staffApi(request, env, path, body) {
  const method = request.method;
  if (path === "/api/staff/exchange" && method === "POST") {
    if (env.CABINET_SOURCE_MODE !== "synthetic") return fail("link_retired", 410);
    if (await limited(env, "staff", request))
      return fail("rate_limited", 429, { "retry-after": "60" });
    if (!validToken(body.token)) return fail("invalid_access_link", 401);
    const raw = random();
    const grant = await directory(env).staff({
      action: "exchange",
      hash: await digest(body.token),
      sessionHash: await digest(raw),
    });
    if (!grant) return fail("invalid_access_link", 401);
    return result(await staffPayload(env, grant), 200, {
      "set-cookie": cookie(staffCookie, raw, 43200),
    });
  }
  const session = await staffSession(request, env);
  if (!session) return fail("unauthorized", 401);
  const { grant, hash } = session;
  if (path === "/api/staff/session" && method === "GET")
    return result(await staffPayload(env, grant));
  if (path === "/api/staff/logout" && method === "POST") return staffLogout(env, hash);
  if (path === "/api/staff/switch" && method === "POST") {
    const scope = await staffScope(env, grant);
    const id = body.workspaceId;
    if (!accountId(id) || !scope.some((entry) => entry.id === id))
      return fail("cabinet_not_found", 404);
    if (!(await cabinet(env, id).attachStaff(await delegation(hash, id), grant)))
      return fail("cabinet_not_found", 404);
    const updated = await directory(env).staff({ action: "switch", hash, workspaceId: id });
    if (!updated) return fail("unauthorized", 401);
    return result(await staffPayload(env, updated));
  }
  return fail("not_found", 404);
}
async function staffLogout(env, hash) {
  if (hash) await directory(env).staff({ action: "logout", hash });
  const headers = new Headers(publicHeaders);
  headers.append("set-cookie", cookie(staffCookie, "", 0));
  headers.append("set-cookie", cookie("cantor_test_session", "", 0));
  return Response.json({ ok: true }, { headers });
}
async function issueCredentials(env, id, body, staff = false) {
  const base = cabinetLogin(body.surname, body.name);
  if (!base) return fail("invalid_person_name");
  const store = directory(env);
  const target = staff ? store : cabinet(env, id);
  if (staff) {
    if (!(await store.staff({ action: "list" })).some((row) => row.id === id && !row.revokedAt))
      return fail("staff_not_found", 404);
  } else if (!(await target.summary())) return fail("cabinet_not_found", 404);
  const login = await store.reserveLogin(base, staff ? "staff:" + id : id);
  return asResult(
    await target.issueLogin(
      login,
      body.name.trim() + " " + body.surname.trim(),
      staff ? id : "cabinet",
    ),
  );
}
async function manageStaff(env, method, body) {
  const store = directory(env);
  if (method === "GET") {
    const [staff, assignees] = await Promise.all([
      store.staff({ action: "list" }),
      trackerAssignees(env),
    ]);
    return result({ staff, assignees });
  }
  if (method !== "POST") return fail("method_not_allowed", 405);
  const { action, staffId } = body;
  if (action === "credentials") return issueCredentials(env, staffId, body, true);
  if (!["create", "update", "reissue", "revoke"].includes(action))
    return fail("invalid_staff_action");
  if (action !== "create" && !/^[a-f0-9]{24}$/.test(staffId || "")) return fail("invalid_staff_id");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const trackerAssigneeId = body.trackerAssigneeId || null;
  const grant = { name, trackerAssigneeId, admin: body.admin, cabinetScope: body.cabinetScope };
  if (action === "create" || action === "update") {
    if (
      !name ||
      name.length > 120 ||
      typeof grant.admin !== "boolean" ||
      !["none", "assigned", "all"].includes(grant.cabinetScope) ||
      (grant.cabinetScope === "assigned" && !trackerAssigneeId)
    )
      return fail("invalid_staff_grant");
    if (
      trackerAssigneeId &&
      !(await trackerAssignees(env)).some(({ id }) => id === trackerAssigneeId)
    )
      return fail("invalid_staff_assignee");
  }
  const token = ["create", "reissue"].includes(action) ? random() : null;
  const response = await store.staff({
    action,
    staffId,
    grant,
    newId: random(12),
    hash: token ? await digest(token) : null,
  });
  if (response.error) return asResult(response);
  return result(
    { ...response, ...(token && env.CABINET_SOURCE_MODE === "synthetic" ? { token } : {}) },
    action === "create" ? 201 : 200,
  );
}
export function isCabinetApi(path) {
  return (
    path.startsWith("/api/cabinet/") ||
    path.startsWith("/api/staff/") ||
    path === "/api/admin/staff" ||
    path === "/api/admin/sandboxes" ||
    path === "/api/admin/session" ||
    path === "/api/admin/login" ||
    path === "/api/admin/logout" ||
    path === "/api/admin/checklist" ||
    path === "/api/admin/cabinets" ||
    path.startsWith("/api/admin/cabinets/")
  );
}
export async function cabinetApi(request, env) {
  const url = new URL(request.url);
  const { pathname: path } = url;
  const method = request.method;
  if (!env.CABINET_ADMIN) return fail("cabinet_unavailable", 503);
  if (!requestAllowed(request, url)) return fail("invalid_origin", 403);
  const portrait = path.match(/^\/api\/admin\/cabinets\/([a-f0-9]{12})\/portrait$/);
  if (portrait) {
    if (!(await ownerAuthorized(request, env))) return fail("owner_required", 403);
    const id = portrait[1];
    if (
      env.CABINET_MANAGED_ONLY === "enabled" &&
      (await directory(env).connection(id))?.source !== "sandbox" &&
      !(await activeTrackerProjects(env)).some(
        (project) => project.accountId === id && project.manager,
      )
    )
      return fail("cabinet_not_found", 404);
    const stub = cabinet(env, id);
    if (method === "GET") return imageResponse(await stub.ownerPortrait());
    if (method !== "PUT") return fail("method_not_allowed", 405);
    const bytes = await readCabinetPortrait(request);
    return bytes ? asResult(await stub.setPortrait(bytes)) : fail("invalid_portrait", 400);
  }
  const body =
    method === "POST"
      ? await readBody(
          request,
          path === "/api/cabinet/sandbox-state"
            ? 512 * 1024
            : path === "/api/cabinet/tutor-profile"
              ? 48_000
              : path === "/api/cabinet/ai-settings"
                ? 128_000
                : path === "/api/cabinet/ai-generate"
                  ? 60_000
                  : undefined,
        )
      : null;
  if (method === "POST" && !body) return fail("invalid_request");
  if (path === "/api/admin/login" && method === "POST") {
    if (await limited(env, "owner", request))
      return fail("rate_limited", 429, { "retry-after": "60" });
    return telegramLogin(body, env);
  }
  if (path.startsWith("/api/staff/")) return staffApi(request, env, path, body);
  if (path.startsWith("/api/admin/")) {
    const staff = await telegramAdmin(request, env);
    const owner = staff?.role === "owner";
    if (!owner && !staff?.grant.admin) return fail("unauthorized", 401);
    if (path === "/api/admin/session" && method === "GET")
      return result(owner ? { role: "owner" } : { role: "staff", name: staff.grant.name });
    if (path === "/api/admin/logout" && method === "POST") {
      if (!owner) await directory(env).staff({ action: "logout", hash: staff.hash });
      const headers = new Headers(publicHeaders);
      headers.append("set-cookie", cookie("cantor_owner_session", "", 0));
      headers.append("set-cookie", cookie(staffCookie, "", 0));
      headers.append("set-cookie", cookie("cantor_test_session", "", 0));
      return Response.json({ ok: true }, { headers });
    }
    if (path === "/api/admin/staff")
      return owner ? manageStaff(env, method, body) : fail("owner_required", 403);
    if (path === "/api/admin/sandboxes") {
      if (!owner) return fail("owner_required", 403);
      if (method !== "POST") return fail("method_not_allowed", 405);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 120 || /[\p{Cc}]/u.test(name)) return fail("invalid_cabinet_name");
      const id = (await digest("Cantor local sandbox:" + name.toLocaleLowerCase("ru"))).slice(
        0,
        12,
      );
      const current = await directory(env).connection(id);
      if (current && current.source !== "sandbox") return fail("cabinet_already_exists", 409);
      const account = current || {
        id,
        name,
        source: "sandbox",
        configured: true,
        assignedStaffIds: [],
      };
      const registration = await directory(env).register(account);
      if (!registration.ok) return asResult(registration);
      const activated = await cabinet(env, id).activate(account);
      return result({ account: { ...account, cabinet: activated.cabinet } }, current ? 200 : 201);
    }
    const staffCabinets = owner
      ? null
      : new Set((await staffScope(env, staff.grant)).map(({ id }) => id));
    if (path === "/api/admin/checklist") {
      if (!["GET", "POST"].includes(method)) return fail("method_not_allowed", 405);
      const id = url.searchParams.get("workspace");
      if (!owner && !staffCabinets.has(id)) return fail("cabinet_not_found", 404);
      if (
        !accountId(id) ||
        !((await directory(env).connection(id)) || (await existingAccount(env, id)))
      ) {
        return fail("cabinet_not_found", 404);
      }
      const stub = cabinet(env, id);
      if (method === "GET") return result({ items: await stub.checklist() });
      const command = checklistCommand(body);
      return command
        ? asResult(await stub.updateChecklist(command))
        : fail("invalid_checklist_item");
    }
    if (path === "/api/admin/cabinets" && method === "GET") {
      const current = await inventory(env, url.searchParams.get("cursor") || undefined);
      return result(
        owner
          ? current
          : {
              accounts: current.accounts
                .filter(({ id }) => staffCabinets.has(id))
                .map(({ assignedStaffIds, ...entry }) => entry),
              unlinkedProjects: [],
              archivedProjects: [],
              cursor: null,
            },
      );
    }
    if (path === "/api/admin/cabinets" && method === "POST") {
      if (!owner) return fail("owner_required", 403);
      const draft = connectionDraft(body);
      if (!draft) return fail("invalid_connection");
      let existing = syntheticAccounts(env).find((entry) => entry.userId === draft.userId);
      const allowed = allowedLegacyAccounts(env);
      if (!existing && allowed) {
        const projects = await activeTrackerProjects(env);
        const possibleIds = [
          ...new Set([
            ...allowed,
            ...projects.flatMap(({ accountId }) => (accountId ? [accountId] : [])),
          ]),
        ];
        const candidates = await Promise.all(
          possibleIds.map((id) => existingAccount(env, id, projects)),
        );
        existing = candidates.find((entry) => entry?.userId === draft.userId);
      } else if (!existing && env.CABINET_LEGACY_ACCOUNTS) {
        for (let cursor, page = 0; page < 12; page++) {
          const list = await env.CABINET_LEGACY_ACCOUNTS.list({
            prefix: "account:",
            limit: 50,
            cursor,
          });
          const accounts = await Promise.all(
            list.keys.map(({ name }) => existingAccount(env, name.slice(8))),
          );
          existing = accounts.find((entry) => entry?.userId === draft.userId);
          if (existing || list.list_complete) break;
          if (page === 11) return fail("inventory_lookup_incomplete", 503);
          cursor = list.cursor;
        }
      }
      const id =
        existing?.id || (await digest("Cantor Avito account:" + draft.userId)).slice(0, 12);
      const { clientId, clientSecret, ...info } = draft;
      const encrypted = await protectCredentials(env, { clientId, clientSecret }, id);
      const metadata = { ...info, id, source: "configured", configured: true };
      const configured = await cabinet(env, id).configure(metadata, encrypted);
      if (!configured.ok) return asResult(configured);
      const registered = await directory(env).register(metadata);
      if (!registered.ok) return asResult(registered);
      return result({ account: { ...metadata, cabinet: await cabinet(env, id).summary() } }, 201);
    }
    const match = path.match(
      /^\/api\/admin\/cabinets\/([a-f0-9]{12})(?:\/(activate|retry|employees|reset|revoke|access-links|reissue-link|revoke-link|refresh|open|sandbox-staff|credentials|activity))?$/,
    );
    if (!match) return fail("not_found", 404);
    const [, id, action] = match;
    if (!owner && !staffCabinets.has(id)) return fail("cabinet_not_found", 404);
    const stub = cabinet(env, id);
    if (action === "credentials" || action === "activity") {
      if (!owner) return fail("owner_required", 403);
      if (method !== "POST") return fail("method_not_allowed", 405);
      if (action === "credentials") return issueCredentials(env, id, body);
      if (typeof body.active !== "boolean") return fail("invalid_activity");
      return asResult(await stub.setActivity(body.active));
    }
    if (action === "open" || action === "sandbox-staff") {
      if (action === "sandbox-staff") {
        if (!owner) return fail("owner_required", 403);
        if (!(await stub.sandbox())) return fail("cabinet_not_found", 404);
        if (method === "GET") return asResult(await directory(env).sandboxAssignments(id));
        if (method !== "POST") return fail("method_not_allowed", 405);
        if (!Array.isArray(body.staffIds)) return fail("invalid_staff_grant");
        return asResult(await directory(env).sandboxAssignments(id, body.staffIds));
      }
      if (method !== "POST") return fail("method_not_allowed", 405);
      if (!(await stub.isActive())) return fail("cabinet_inactive", 409);
      if (!owner) {
        if (!(await stub.attachStaff(await delegation(staff.hash, id), staff.grant)))
          return fail("cabinet_not_found", 404);
        if (!(await directory(env).staff({ action: "switch", hash: staff.hash, workspaceId: id })))
          return fail("unauthorized", 401);
        const headers = new Headers(publicHeaders);
        headers.append("set-cookie", cookie(staffCookie, staff.raw, 43200));
        headers.append("set-cookie", cookie("cantor_test_session", "", 0));
        return Response.json({ ok: true }, { headers });
      }
      const token = random();
      const session = await stub.attachStaff(await digest(token), {
        id: "owner",
        name: "Владелец",
        expiry: Date.now() + 3600_000,
      });
      if (!session) return fail("cabinet_unavailable", 503);
      const headers = new Headers(publicHeaders);
      headers.append("set-cookie", cookie(staffCookie, "", 0));
      headers.append("set-cookie", cookie("cantor_test_session", `${id}.${token}`, 3600));
      return Response.json({ ok: true }, { headers });
    }
    if (method === "GET" && !action) {
      const details = await stub.details();
      return result(owner ? details : { ...details, accessLinks: [], legacy: [] });
    }
    if (!owner && action !== "refresh" && action !== "retry") return fail("owner_required", 403);
    if (method !== "POST") return fail("method_not_allowed", 405);
    if (action === "activate") {
      const metadata = (await directory(env).connection(id)) || (await existingAccount(env, id));
      if (!metadata?.configured) return fail("connection_unavailable", 404);
      if (metadata.activationAllowed === false) return fail("activation_unavailable", 403);
      const activated = await stub.activate(metadata);
      return asResult(activated);
    }
    if (action === "refresh") return asResult(await stub.refresh());
    if (action === "retry") return asResult(await stub.retry());
    if (
      ["access-links", "reissue-link"].includes(action) &&
      env.CABINET_SOURCE_MODE !== "synthetic"
    )
      return fail("link_retired", 410);
    if (action === "access-links") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 120) return fail("invalid_access_name");
      return asResult(await stub.createAccessLink(name));
    }
    if (action === "reissue-link" || action === "revoke-link") {
      return asResult(
        await stub.changeAccessLink(body.linkId, action === "reissue-link" ? "reissue" : "revoke"),
      );
    }
    if ((action === "employees" || action === "reset") && env.CABINET_SOURCE_MODE !== "synthetic") {
      return fail("access_link_required", 410);
    }
    if (action === "employees") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const login = typeof body.login === "string" ? body.login.trim().toLowerCase() : "";
      if (!name || name.length > 120 || !employeeLogin(login)) return fail("invalid_employee");
      return asResult(await stub.createEmployee(name, login));
    }
    if (action === "reset" || action === "revoke")
      return asResult(await stub.changeEmployee(body.employeeId, action));
    return fail("method_not_allowed", 405);
  }
  if (path === "/api/cabinet/exchange" && method === "POST") {
    if (env.CABINET_SOURCE_MODE !== "synthetic") return fail("link_retired", 410);
    if (await limited(env, "employee", request))
      return fail("rate_limited", 429, { "retry-after": "60" });
    if (
      !accountId(body.workspaceId) ||
      typeof body.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(body.token)
    ) {
      return fail("invalid_access_link", 401);
    }
    const session = await cabinet(env, body.workspaceId).exchangeAccessLink(
      await digest(body.token),
    );
    if (!session) return fail("invalid_access_link", 401);
    return result(session.identity, 200, {
      "set-cookie": cookie("cantor_test_session", `${body.workspaceId}.${session.token}`, 43200),
    });
  }
  if (path === "/api/cabinet/login" && method === "POST") {
    if (await limited(env, "employee", request))
      return fail("rate_limited", 429, { "retry-after": "60" });
    const login = typeof body.login === "string" ? body.login.trim().toLowerCase() : "";
    if (
      !employeeLogin(login) ||
      typeof body.password !== "string" ||
      !body.password ||
      body.password.length > 256
    )
      return fail("invalid_credentials", 401);
    const store = directory(env);
    const target =
      env.CABINET_SOURCE_MODE === "synthetic" && accountId(body.workspaceId)
        ? body.workspaceId
        : await store.lookupLogin(login);
    const staff = target?.startsWith("staff:");
    const data =
      target && !staff
        ? await cabinet(env, target).login(login, body.password)
        : await store.login(login, body.password, target?.slice(6) || "missing");
    if (!data) return fail("invalid_credentials", 401);
    const headers = new Headers(publicHeaders);
    if (staff) headers.append("set-cookie", cookie(staffCookie, data.token, 43200));
    headers.append(
      "set-cookie",
      cookie("cantor_test_session", staff ? "" : target + "." + data.token, staff ? 0 : 43200),
    );
    if (!staff) headers.append("set-cookie", cookie(staffCookie, "", 0));
    return Response.json(staff ? { staff: true } : data.identity, { headers });
  }
  if (path === "/api/cabinet/logout" && method === "POST" && staffRaw(request))
    return staffLogout(env, (await staffSession(request, env))?.hash);
  const access = await cabinetSession(request, env);
  if (!access) return fail("unauthorized", 401);
  const { stub, token, workspaceId } = access;
  if (path === "/api/cabinet/logout" && method === "POST") {
    await stub.logout(token);
    return result({ ok: true }, 200, { "set-cookie": cookie("cantor_test_session", "", 0) });
  }
  if (path === "/api/cabinet/session" && method === "GET") {
    const identity = await stub.identify(token);
    return identity ? result(identity) : fail("unauthorized", 401);
  }
  if (path === "/api/cabinet/sandbox-state") {
    if (method !== "GET" && method !== "POST") return fail("method_not_allowed", 405);
    const area = method === "GET" ? url.searchParams.get("area") : body.area;
    const requested = method === "GET" ? url.searchParams.get("workspaceId") : body.workspaceId;
    if (requested !== workspaceId) return fail("cabinet_scope_required", 403);
    if (!["ads", "crm", "preferences"].includes(area)) return fail("invalid_sandbox_area");
    if (
      method === "POST" &&
      (!Number.isSafeInteger(body.revision) || body.revision < 0 || !Object.hasOwn(body, "value"))
    )
      return fail("invalid_sandbox_state");
    return asResult(
      await stub.sandboxState(
        token,
        area,
        method === "POST" ? { revision: body.revision, value: body.value } : null,
      ),
    );
  }
  if (path === "/api/cabinet/password" && method === "POST") {
    if (access.staff) return fail("method_not_allowed", 405);
    if (
      typeof body.password !== "string" ||
      body.password.trim().length < 12 ||
      body.password.length > 256
    )
      return fail("invalid_password");
    const data = await stub.changePassword(token, body.password);
    if (!data) return fail("invalid_password_or_session", 403);
    return result(data.identity, 200, {
      "set-cookie": cookie("cantor_test_session", `${workspaceId}.${data.token}`, 43200),
    });
  }
  if (path === "/api/cabinet/tutor-profile" && method === "GET") {
    return asResult(await stub.tutorProfile(token));
  }
  if (path === "/api/cabinet/tutor-profile" && method === "POST") {
    if (body.workspaceId !== workspaceId) return fail("cabinet_scope_required", 403);
    const patch = cabinetProfilePatch(body.fields);
    return patch ? asResult(await stub.tutorProfile(token, patch)) : fail("invalid_profile");
  }
  if (path === "/api/cabinet/ai-settings" && method === "GET") {
    return asResult(await stub.aiSettings(token));
  }
  if (path === "/api/cabinet/ai-settings" && method === "POST") {
    const partial = Object.hasOwn(body, "patch");
    if (partial && body.workspaceId !== workspaceId) return fail("cabinet_scope_required", 403);
    const settings = normalizeCabinetAiSettings(partial ? body.patch : body, partial);
    return settings
      ? asResult(await stub.aiSettings(token, settings))
      : fail("invalid_ai_settings");
  }
  if (path === "/api/cabinet/ai-generate" && method === "POST") {
    if ((await stub.identify?.(token))?.sandbox) return fail("sandbox_has_no_avito", 409);
    if (body.workspaceId !== workspaceId) return fail("cabinet_scope_required", 403);
    if (!env.AI || !env.CABINET_AI_LIMIT) return fail("ai_unavailable", 503);
    if (
      !Array.isArray(body.messages) ||
      body.messages.length > 60 ||
      !Array.isArray(body.availableStarts) ||
      body.availableStarts.length > 120
    )
      return fail("invalid_request");
    const scoped = await stub.aiSettings(token);
    if (scoped.error) return asResult(scoped);
    const limited = await env.CABINET_AI_LIMIT.limit({ key: workspaceId });
    if (!limited.success) return fail("rate_limited", 429, { "retry-after": "60" });
    const settings = scoped.settings;
    const offered = new Set(body.availableStarts);
    const windows = settings.diagnosticWindows
      .filter(({ startsAt }) => offered.has(startsAt) && Date.parse(startsAt) > Date.now())
      .map(
        ({ startsAt }) =>
          new Date(startsAt).toLocaleString("ru-RU", {
            timeZone: "Europe/Moscow",
            dateStyle: "long",
            timeStyle: "short",
          }) + " МСК · 30 минут",
      );
    const approvedAnswers = settings.questions
      .filter(({ answer }) => answer)
      .map(({ question, answer }) => JSON.stringify({ question, approvedAnswer: answer }))
      .reverse()
      .filter((line) => line.length <= 3000)
      .join("\n");
    return aiManager(
      new Request(request.url, {
        method: "POST",
        body: JSON.stringify({
          settings: {
            ...settings,
            questions: undefined,
            diagnosticWindows: undefined,
            slots: windows.join("\n") || "Свободные окна не указаны.",
          },
          messages: body.messages,
          feedback: body.feedback,
          approvedAnswers,
          reviewOnUnknown: true,
        }),
      }),
      env,
      publicHeaders,
      { confirmedProfile: scoped.profileContext },
    );
  }
  if (path === "/api/cabinet/refresh" && method === "POST") {
    return asResult(await stub.refresh(token));
  }
  if (path === "/api/cabinet/media" && method === "GET") {
    const key = url.searchParams.get("key");
    if (!/^[a-f0-9]{64}$/.test(key || "") || [...url.searchParams.keys()].some((k) => k !== "key"))
      return fail("not_found", 404);
    const approved = await stub.approvedPortrait?.(token, key);
    if (approved) return imageResponse(approved);
    const feedAsset = await stub.ownedFeedImage(token, key);
    if (feedAsset) {
      const image = await fetchOwnedFeedImage(env.CABINET_LEGACY_ACCOUNTS, workspaceId, feedAsset);
      return image
        ? new Response(image.body, {
            headers: {
              ...publicHeaders,
              "content-type": image.type,
              "referrer-policy": "no-referrer",
            },
          })
        : fail("image_unavailable", 502);
    }
    const asset = await stub.messengerImage(token, key);
    if (asset) {
      const image = await fetchOwnedAvitoImage(asset);
      return image
        ? new Response(image.body, {
            headers: {
              ...publicHeaders,
              "content-type": image.type,
              "referrer-policy": "no-referrer",
            },
          })
        : fail("image_unavailable", 502);
    }
    if (workspaceId !== "6c974a5d5326") return fail("not_found", 404);
    if (!(await stub.canReadMedia(token, key))) return fail("not_found", 404);
    const image = await env.CABINET_DOBRYNINA_MEDIA?.get(`image:${key}`, "arrayBuffer");
    if (!image) return fail("not_found", 404);
    return new Response(image, {
      headers: { ...publicHeaders, "content-type": "image/jpeg", "referrer-policy": "no-referrer" },
    });
  }
  if (path === "/api/cabinet/bootstrap" && method === "GET")
    return asResult(await stub.bootstrap(token));
  if (path === "/api/cabinet/chat" && method === "GET")
    return asResult(await stub.chat(token, url.searchParams.get("id")));
  return fail("not_found", 404);
}
function asResult(data) {
  return data.error ? fail(data.error, data.status || 400) : result(data);
}

function imageResponse(body) {
  return body
    ? new Response(body, {
        headers: {
          ...publicHeaders,
          "content-type": "image/jpeg",
          "referrer-policy": "no-referrer",
        },
      })
    : fail("not_found", 404);
}
