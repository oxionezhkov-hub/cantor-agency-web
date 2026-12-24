import {
  cookie,
  cookieValue,
  digest,
  directory,
  equal,
  fail,
  ownerSignature,
  random,
  result,
} from "./cabinet-admin.mjs";

const duration = 12 * 60 * 60;
const sessionName = "cantor_owner_session";
const eligible = (user) => user?.active && user.tgId && user.v && /^[\w-]{1,40}$/.test(user.id);
const hasAdmin = (grant, user) =>
  grant?.admin === true && !grant.revokedAt && grant.trackerAssigneeId === user.id;

async function getTeam(env) {
  // Local Wrangler exercises the same signed-token path with its existing synthetic owner fixture.
  if (
    env.CABINET_SOURCE_MODE === "synthetic" &&
    !env.CABINET_TASKS_PROJECTS &&
    env.CABINET_OWNER_PASSWORD_SHA256
  ) {
    return {
      secret: env.CABINET_OWNER_PASSWORD_SHA256,
      users: [{ id: "fixture", v: 1, active: true, name: "Тест", tgId: "local", role: "owner" }],
    };
  }
  const team = await env.CABINET_TASKS_PROJECTS?.get("at:team", "json");
  return team?.secret && Array.isArray(team.users) ? team : null;
}

// The existing Avito Tasks / finance sign-in signs the staff id and its access version.
async function trackerSignature(team, user) {
  return (await ownerSignature("s:" + user.id + "." + user.v, team.secret)).slice(0, 32);
}

async function signSession(env, team, user, payload) {
  const proof = await trackerSignature(team, user);
  return ownerSignature(
    ["admin-tg-v1", payload, user.role, user.tgId, proof].join(":"),
    env.CABINET_SESSION_SECRET,
  );
}

export async function telegramAdmin(request, env) {
  const rawCookie = cookieValue(request, sessionName);
  const parts = /^([\w-]{1,40})\.(\d{10})\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(rawCookie);
  if (!parts || !env.CABINET_SESSION_SECRET) return null;
  const [, id, expires, raw, mac] = parts;
  const now = Math.floor(Date.now() / 1000);
  if (Number(expires) <= now || Number(expires) > now + duration) return null;
  const team = await getTeam(env);
  const user = team?.users.find((entry) => entry.id === id);
  if (
    !eligible(user) ||
    !equal(mac, await signSession(env, team, user, [id, expires, raw].join(".")))
  )
    return null;
  if (user.role === "owner") return { role: "owner" };
  const hash = await digest(raw);
  const grant = await directory(env).staff({ action: "session", hash });
  return hasAdmin(grant, user) ? { role: "staff", grant, raw, hash } : null;
}

async function trackerLogin(env, action, body) {
  const request = new Request(
    "https://mainweb.oxion-ezhkov.workers.dev/api/dashboard/avito-tasks/login-" + action,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "manual",
      body: JSON.stringify(body),
    },
  );
  const response = await env.CABINET_TASKS_AUTH.fetch(request);
  const data = await response.json();
  if (!response.ok) {
    const known = [
      "too_soon",
      "too_many",
      "bad_challenge",
      "expired",
      "wrong_code",
      "send_failed",
      "blocked",
      "no_telegram",
    ];
    return known.includes(data.error)
      ? fail(data.error, response.status)
      : fail("telegram_unavailable", 503);
  }
  return data;
}

export async function telegramLogin(body, env) {
  if (!env.CABINET_SESSION_SECRET) return fail("telegram_unavailable", 503);
  const team = await getTeam(env);
  if (!team) return fail("telegram_unavailable", 503);
  const grants = await directory(env).staff({ action: "list" });
  const users = team.users.filter(
    (user) =>
      eligible(user) && (user.role === "owner" || grants.some((grant) => hasAdmin(grant, user))),
  );
  if (body.action === "people")
    return result({ people: users.map(({ id, name }) => ({ id, name })) });
  let token = body.token;
  if (body.action === "code" || body.action === "verify") {
    const send = body.action === "code";
    const id = send ? body.userId : String(body.challenge).split(".")[0];
    if (!users.some((user) => user.id === id)) return fail("forbidden", 403);
    if (
      !send &&
      (typeof body.challenge !== "string" ||
        body.challenge.length > 160 ||
        !/^\d{6}$/.test(body.code))
    )
      return fail("wrong_code", 401);
    try {
      const data = await trackerLogin(
        env,
        body.action,
        send ? { userId: id } : { challenge: body.challenge, code: body.code },
      );
      if (data instanceof Response) return data;
      if (send)
        return data.challenge?.startsWith(id + ".")
          ? result({ challenge: data.challenge })
          : fail("telegram_unavailable", 503);
      if (data.me?.id !== id || !data.token?.startsWith(id + ".")) return fail("forbidden", 403);
      token = data.token;
    } catch {
      return fail("telegram_unavailable", 503);
    }
  } else if (body.action !== "sso") return fail("invalid_credentials", 401);
  if (typeof token !== "string" || token.length > 128) return fail("invalid_credentials", 401);
  const user = users.find((entry) => entry.id === token.split(".")[0]);
  if (!user || !equal(token, [user.id, user.v, await trackerSignature(team, user)].join(".")))
    return fail("invalid_credentials", 401);
  const role = user.role === "owner" ? "owner" : "staff";
  const raw = random();
  if (role === "staff") {
    const access = grants.find((grant) => hasAdmin(grant, user));
    const grant = await directory(env).staff({
      action: "telegram",
      staffId: access.id,
      sessionHash: await digest(raw),
    });
    if (!hasAdmin(grant, user)) return fail("forbidden", 403);
  }
  const payload = [user.id, Math.floor(Date.now() / 1000) + duration, raw].join(".");
  const signature = await signSession(env, team, user, payload);
  return result({ role }, 200, {
    "set-cookie": cookie(sessionName, payload + "." + signature, duration),
  });
}
