import { fetchOwnedAvitoImage } from "./cabinet-messenger-media.mjs";
import { aiManager } from "./ai-manager.mjs";
import { normalizeCabinetAiSettings } from "./cabinet-ai-settings.mjs";
import { activeTrackerProjects, trackerProjects } from "./tracker-inventory.mjs";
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
async function ownerSignature(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
const cookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
const cookieValue = (request, name) =>
  request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1] || "";
const cabinet = (env, id) => env.CABINET_ADMIN.getByName(`cabinet:${id}`);
const directory = (env) => env.CABINET_ADMIN.getByName("directory");
const sessionParts = (request) =>
  cookieValue(request, "cantor_test_session").match(/^([a-f0-9]{12})\.([a-f0-9]{64})$/);
export function hasCabinetSession(request) {
  return Boolean(sessionParts(request));
}
async function ownerAuthorized(request, env) {
  if (!env.CABINET_OWNER_PASSWORD_SHA256 || !env.CABINET_SESSION_SECRET) return false;
  const parts = cookieValue(request, "cantor_owner_session").match(/^(\d{10})\.([a-f0-9]{64})$/);
  const now = Math.floor(Date.now() / 1000);
  return Boolean(
    parts &&
    Number(parts[1]) >= now &&
    Number(parts[1]) <= now + 43200 &&
    equal(parts[2], await ownerSignature(parts[1], env.CABINET_SESSION_SECRET)),
  );
}
async function testerIdentity(request, env) {
  const parts = sessionParts(request);
  if (!parts || !env.CABINET_ADMIN) return null;
  return cabinet(env, parts[1]).identify(await digest(parts[2]));
}
export async function cabinetIdentity(request, env) {
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/admin/"))
    return (await ownerAuthorized(request, env)) ? { role: "owner" } : null;
  const parts = sessionParts(request);
  if (!parts || !env.CABINET_ADMIN) return null;
  const sessionId = await digest(parts[2]);
  const identity = await cabinet(env, parts[1]).identify(sessionId);
  return identity ? { ...identity, sessionId } : null;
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
      env.CABINET_MANAGED_ONLY !== "enabled" ||
      projects.some((project) => project.accountId === entry.id && project.manager),
  );
  const accounts = [];
  for (let i = 0; i < entries.length; i += 8) {
    accounts.push(
      ...(await Promise.all(
        entries.slice(i, i + 8).map(async (entry) => ({
          ...entry,
          cabinet: await cabinet(env, entry.id).summary(),
        })),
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

export function isCabinetApi(path) {
  return (
    path.startsWith("/api/cabinet/") ||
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
  const body =
    method === "POST"
      ? await readBody(
          request,
          path === "/api/cabinet/ai-settings"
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
    if (
      !env.CABINET_SESSION_SECRET ||
      typeof body.password !== "string" ||
      body.password.length > 1024 ||
      !equal(await digest(body.password), env.CABINET_OWNER_PASSWORD_SHA256 || "")
    ) {
      return fail("invalid_credentials", 401);
    }
    const expires = String(Math.floor(Date.now() / 1000) + 43200);
    const mac = await ownerSignature(expires, env.CABINET_SESSION_SECRET);
    return result({ role: "owner" }, 200, {
      "set-cookie": cookie("cantor_owner_session", `${expires}.${mac}`, 43200),
    });
  }
  if (path.startsWith("/api/admin/")) {
    if (!(await ownerAuthorized(request, env))) return fail("unauthorized", 401);
    if (path === "/api/admin/session" && method === "GET") return result({ role: "owner" });
    if (path === "/api/admin/logout" && method === "POST")
      return result({ ok: true }, 200, { "set-cookie": cookie("cantor_owner_session", "", 0) });
    if (path === "/api/admin/checklist") {
      if (!["GET", "POST"].includes(method)) return fail("method_not_allowed", 405);
      const id = url.searchParams.get("workspace");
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
    if (path === "/api/admin/cabinets" && method === "GET")
      return result(await inventory(env, url.searchParams.get("cursor") || undefined));
    if (path === "/api/admin/cabinets" && method === "POST") {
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
      /^\/api\/admin\/cabinets\/([a-f0-9]{12})(?:\/(activate|retry|employees|reset|revoke|access-links|reissue-link|revoke-link|refresh))?$/,
    );
    if (!match) return fail("not_found", 404);
    const [, id, action] = match;
    const stub = cabinet(env, id);
    if (method === "GET" && !action) return result(await stub.details());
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
      !accountId(body.workspaceId) ||
      !employeeLogin(login) ||
      typeof body.password !== "string" ||
      body.password.length > 256
    ) {
      return fail("invalid_credentials", 401);
    }
    const data = await cabinet(env, body.workspaceId).login(login, body.password);
    if (!data) return fail("invalid_credentials", 401);
    return result(data.identity, 200, {
      "set-cookie": cookie("cantor_test_session", `${body.workspaceId}.${data.token}`, 43200),
    });
  }
  const parts = sessionParts(request);
  if (!parts) return fail("unauthorized", 401);
  const stub = cabinet(env, parts[1]);
  const token = await digest(parts[2]);
  if (path === "/api/cabinet/logout" && method === "POST") {
    await stub.logout(token);
    return result({ ok: true }, 200, { "set-cookie": cookie("cantor_test_session", "", 0) });
  }
  if (path === "/api/cabinet/session" && method === "GET") {
    const identity = await stub.identify(token);
    return identity ? result(identity) : fail("unauthorized", 401);
  }
  if (path === "/api/cabinet/password" && method === "POST") {
    if (
      typeof body.password !== "string" ||
      body.password.trim().length < 12 ||
      body.password.length > 256
    )
      return fail("invalid_password");
    const data = await stub.changePassword(token, body.password);
    if (!data) return fail("invalid_password_or_session", 403);
    return result(data.identity, 200, {
      "set-cookie": cookie("cantor_test_session", `${parts[1]}.${data.token}`, 43200),
    });
  }
  if (path === "/api/cabinet/ai-settings" && method === "GET") {
    return asResult(await stub.aiSettings(token));
  }
  if (path === "/api/cabinet/ai-settings" && method === "POST") {
    const partial = Object.hasOwn(body, "patch");
    if (partial && body.workspaceId !== parts[1]) return fail("cabinet_scope_required", 403);
    const settings = normalizeCabinetAiSettings(partial ? body.patch : body, partial);
    return settings
      ? asResult(await stub.aiSettings(token, settings))
      : fail("invalid_ai_settings");
  }
  if (path === "/api/cabinet/ai-generate" && method === "POST") {
    if (body.workspaceId !== parts[1]) return fail("cabinet_scope_required", 403);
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
    const limited = await env.CABINET_AI_LIMIT.limit({ key: parts[1] });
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
    );
  }
  if (path === "/api/cabinet/refresh" && method === "POST") {
    return asResult(await stub.refresh(token));
  }
  if (path === "/api/cabinet/media" && method === "GET") {
    const key = url.searchParams.get("key");
    if (!/^[a-f0-9]{64}$/.test(key || "") || [...url.searchParams.keys()].some((k) => k !== "key"))
      return fail("not_found", 404);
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
    if (parts[1] !== "6c974a5d5326") return fail("not_found", 404);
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
