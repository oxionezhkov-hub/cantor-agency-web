import { observedMessengerMedia } from "./cabinet-messenger-media.mjs";
const origin = "https://api.avito.ru";
export const PAGE_SIZE = 25;
export const IMPORT_STEPS_PER_BATCH = 400;
const text = (v, length) => (typeof v === "string" ? v.slice(0, length) : "");
const date = (value) => {
  const numeric = typeof value === "number" || /^\d+$/.test(String(value)) ? Number(value) : NaN;
  if (Number.isFinite(numeric) && numeric > 0) return numeric < 1e12 ? numeric * 1000 : numeric;
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};
const id = (v) => (/^[A-Za-z0-9_~-]{1,150}$/.test(String(v ?? "")) ? String(v) : "");
const rows = (data, key) => {
  if (!Array.isArray(data[key])) throw new SourceError("unexpected_source_response");
  return data[key].slice(0, PAGE_SIZE);
};
export class SourceError extends Error {
  constructor(code, status = 0, retryAfter = null) {
    super(code);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
async function official(env, path, options = {}) {
  if (env.CABINET_SOURCE_MODE === "synthetic") return synthetic(path, options);
  if (env.CABINET_SOURCE_MODE !== "avito") throw new SourceError("source_not_configured");
  let response;
  try {
    response = await fetch(origin + path, {
      ...options,
      headers: { "x-source": "cantor-dashboard", ...options.headers },
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new SourceError(path === "/token" ? "avito_token_transport" : "avito_read_transport");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new SourceError(
      "avito_http_" + response.status,
      response.status,
      response.headers.get("retry-after"),
    );
  }
  const reader = response.body.getReader();
  const parts = [];
  let bytes = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > 4 * 1024 * 1024) {
      await reader.cancel();
      throw new SourceError("source_response_too_large");
    }
    parts.push(chunk.value);
  }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new SourceError(
      path === "/token" ? "avito_token_response_invalid" : "unexpected_source_response",
    );
  }
}
export async function getToken(env, credentials, userId) {
  if (env.CABINET_SOURCE_MODE === "synthetic")
    return { value: userId, expires: Date.now() + 3600000 };
  const result = await official(env, "/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }),
  });
  if (typeof result.access_token !== "string") throw new SourceError("source_token_invalid");
  return {
    value: result.access_token,
    expires: Date.now() + 1000 * Math.max(0, Number(result.expires_in) - 60 || 0),
  };
}
const auth = (token) => ({ headers: { authorization: "Bearer " + token.value } });
export async function checkConnection(env, token, userId) {
  const account = await official(env, "/core/v1/accounts/self", auth(token));
  if (String(account.id) !== userId) throw new SourceError("avito_account_mismatch", 403);
  return {
    displayName: text(account.name, 120),
    profileUrl: /^https:\/\/(www\.)?avito\.ru\//.test(account.profile_url || "")
      ? text(account.profile_url, 500)
      : "",
  };
}
function message(m, userId) {
  return {
    id: id(m.id),
    at: date(m.created),
    author: m.type === "system" ? "system" : String(m.author_id) === userId ? "manager" : "client",
    type: text(m.type, 30) || "text",
    text: text(m.content?.text || m.content?.call?.status || "", 10000),
  };
}
function chat(c, userId) {
  const other = Array.isArray(c.users)
    ? c.users.find((entry) => String(entry.id) !== userId)
    : undefined;
  const last = message(c.last_message || {}, userId);
  return {
    id: id(c.id),
    name: text(other?.name, 120) || "Собеседник",
    itemId: id(c.context?.value?.id) || undefined,
    itemTitle: text(c.context?.value?.title, 250),
    lastAt: last.at || date(c.updated || c.created),
    lastMessageId: last.id,
    lastText: last.text.slice(0, 1500),
    lastAuthor: last.author,
  };
}
export function listingCity(a) {
  const explicit = a.address?.city || a.city;
  if (explicit) return text(explicit, 120);
  if (typeof a.address !== "string") return "";
  const parts = a.address
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (
      /обл(?:асть|[.]|$)|край$|республ|^респ[.]|округ|поселение|г[.]о[.]|р-н|район|^\d{6}$| АО$/iu.test(
        part,
      )
    )
      continue;
    if (/^(?:ул[.]|улица |проспект |д[.] |мкр[.]|пер[.]|шоссе |метро |\d)/iu.test(part)) break;
    return text(part.replace(/^г[.]\s*/i, ""), 120);
  }
  return "";
}

export function trafficRange(now, days) {
  const moscow = now + 3 * 3600000;
  const to = new Date(moscow - 86400000).toISOString().slice(0, 10);
  const month = new Date(moscow).toISOString().slice(0, 8) + "01";
  const rolling = new Date(moscow - (days || 14) * 86400000).toISOString().slice(0, 10);
  return { from: days || month > rolling ? rolling : month, to };
}

function ad(a) {
  return {
    id: id(a.id),
    title: text(a.title, 250),
    status: text(a.status, 50) || "unknown",
    price: typeof a.price === "number" ? a.price : null,
    url: /^https:\/\/(www\.)?avito\.ru\//.test(a.url || "") ? text(a.url, 1000) : "",
    city: listingCity(a),
    description: null,
  };
}
export async function readStatistics(env, token, userId, now = Date.now()) {
  const { from: dateFrom, to: dateTo } = trafficRange(now);
  const authorization = auth(token);
  // Avito exposes aggregate statistics through an expressly read-only POST.
  const data = await official(env, `/stats/v2/accounts/${userId}/items`, {
    method: "POST",
    headers: { ...authorization.headers, "content-type": "application/json" },
    body: JSON.stringify({
      dateFrom,
      dateTo,
      metrics: ["impressions", "views", "contacts", "allSpending"],
      grouping: "day",
      limit: 30,
      offset: 0,
    }),
  });
  if (!Array.isArray(data.result?.groupings)) throw new SourceError("unexpected_source_response");
  const rowsByDay = new Map(
    data.result.groupings.flatMap((group) => {
      const millis = date(group.id);
      if (!millis) return [];
      const day = new Date(millis).toISOString().slice(0, 10);
      if (day < dateFrom || day > dateTo) return [];
      const fields = Object.fromEntries(
        (group.metrics || []).map(({ slug, value }) => [slug, value]),
      );
      const { impressions, views, contacts, allSpending } = fields;
      if (![impressions, views, contacts, allSpending].every(Number.isFinite)) return [];
      return [
        [day, { date: day, shows: impressions, views, contacts, spendRub: allSpending / 100 }],
      ];
    }),
  );
  const accountDaily = [...rowsByDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { accountDaily, defaultPeriod: { from: dateFrom, to: dateTo } };
}
export async function readBalance(env, token, userId) {
  const result = await official(env, `/core/v1/accounts/${userId}/balance/`, auth(token));
  if (![result.real, result.bonus].every(Number.isFinite))
    throw new SourceError("unexpected_source_response");
  return { real: result.real, bonus: result.bonus };
}
export async function readListingStatistics(env, token, userId, adIds, now = Date.now(), days) {
  const { from, to } = trafficRange(now, days);
  // The official statistics route accepts 1,000 listing IDs per request.
  const limit = 1000;
  const requested = new Set(
    adIds.filter((id) => /^\d+$/.test(id) && Number.isSafeInteger(Number(id))).slice(0, limit),
  );
  if (!requested.size) return { from, to, items: [] };
  const data = await official(env, `/stats/v2/accounts/${userId}/items`, {
    method: "POST",
    headers: { ...auth(token).headers, "content-type": "application/json" },
    body: JSON.stringify({
      dateFrom: from,
      dateTo: to,
      grouping: "item",
      metrics: ["impressions", "views", "contacts", "allSpending"],
      filter: { itemIDs: [...requested].map(Number) },
      limit,
      offset: 0,
    }),
  });
  if (!Array.isArray(data.result?.groupings)) throw new SourceError("unexpected_source_response");
  const items = new Map();
  for (const group of data.result.groupings) {
    const adId = String(group.id);
    if (!requested.has(adId)) continue;
    const values = Object.fromEntries(
      (group.metrics || []).map(({ slug, value }) => [slug, value]),
    );
    const numeric = (value) => (Number.isFinite(value) ? value : null);
    items.set(adId, {
      adId,
      shows: numeric(values.impressions),
      views: numeric(values.views),
      contacts: numeric(values.contacts),
      spendRub: Number.isFinite(values.allSpending) ? values.allSpending / 100 : null,
    });
  }
  return { from, to, items: [...items.values()] };
}
export async function readAdvance(env, token) {
  const data = await official(env, "/cpa/v3/balanceInfo", {
    method: "POST",
    headers: { ...auth(token).headers, "content-type": "application/json" },
    body: "{}",
  });
  if (!Number.isSafeInteger(data.balance)) throw new SourceError("unexpected_source_response");
  return { rub: data.balance / 100 };
}
export async function readPage(env, token, userId, phase, page, chatId, ownerProfileUrl = null) {
  const offset = page * PAGE_SIZE;
  const options = auth(token);
  if (phase === "ads") {
    const data = await official(
      env,
      `/core/v1/items?per_page=${PAGE_SIZE}&page=${page + 1}&status=active,old,removed,blocked,rejected`,
      options,
    );
    const list = rows(data, "resources");
    const items = list
      .filter((entry) => entry && typeof entry === "object")
      .map(ad)
      .filter((item) => item.id);
    return { more: list.length >= PAGE_SIZE, items, skipped: list.length - items.length };
  }
  if (phase === "chats") {
    const data = await official(
      env,
      `/messenger/v2/accounts/${userId}/chats?limit=${PAGE_SIZE}&offset=${offset}`,
      options,
    );
    const list = rows(data, "chats");
    const items = (
      await Promise.all(
        list
          .filter((entry) => entry && typeof entry === "object")
          .map(async (entry) => ({
            ...chat(entry, userId),
            ownedMedia: await observedMessengerMedia(entry, userId, Date.now(), ownerProfileUrl),
          })),
      )
    ).filter((entry) => entry.id && entry.lastAt);
    return { more: list.length >= PAGE_SIZE, items, skipped: list.length - items.length };
  }
  if (phase === "messages" && id(chatId)) {
    const data = await official(
      env,
      `/messenger/v3/accounts/${userId}/chats/${chatId}/messages/?limit=${PAGE_SIZE}&offset=${offset}`,
      options,
    );
    const list = rows(data, "messages");
    const items = list
      .map((entry) => message(entry, userId))
      .filter((entry) => entry.id && entry.at);
    return { more: list.length >= PAGE_SIZE, items, skipped: list.length - items.length };
  }
  throw new SourceError("unknown_import_phase");
}
function synthetic(path, options) {
  const userId = options.headers?.authorization?.slice(7) || "101";
  const now = Math.floor(Date.now() / 1000);
  if (path === "/token") return { access_token: "synthetic", expires_in: 3600 };
  if (path === "/core/v1/accounts/self") return { id: userId, name: "Тестовый профиль " + userId };
  if (path === "/cpa/v3/balanceInfo") return { balance: -42050 };
  if (path.endsWith("/balance/")) return { real: 1200, bonus: 50 };
  if (path.startsWith("/stats/")) {
    const payload = JSON.parse(options.body || "{}");
    return {
      result: {
        groupings: (payload.filter?.itemIDs || []).map((id) => ({
          id,
          metrics: [
            { slug: "impressions", value: 120 },
            { slug: "views", value: 34 },
            { slug: "contacts", value: 0 },
          ],
        })),
      },
    };
  }
  if (path.startsWith("/core/v1/items?"))
    return {
      resources: [
        { id: userId + "01", title: "Занятия по математике", status: "active", price: 1900 },
      ],
    };
  if (path.includes("/messages/"))
    return {
      messages: [
        {
          id: "synthetic-message",
          created: now,
          author_id: "102",
          type: "text",
          content: { text: "Здравствуйте! Есть свободное время для занятия?" },
        },
      ],
    };
  return {
    chats: [
      {
        id: "synthetic-chat-" + userId,
        created: now,
        users: [{ id: "102", name: "Тестовый ученик " + userId }],
        context: { value: { id: userId + "01" } },
      },
    ],
  };
}
