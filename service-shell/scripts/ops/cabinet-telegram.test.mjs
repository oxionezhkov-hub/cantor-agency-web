import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { telegramLogin, telegramAdmin } from "./cabinet-telegram.mjs";

function fixture() {
  const users = ["owner", "alice", "bob", "inactive"].map((id, index) => ({
    id,
    v: 1,
    active: id !== "inactive",
    name: id,
    tgId: 100 + index,
    role: index === 0 ? "owner" : "manager",
  }));
  const team = { secret: "test-team-key", users };
  const token = (id) =>
    id +
    ".1." +
    createHmac("sha256", team.secret)
      .update("s:" + id + ".1")
      .digest("hex")
      .slice(0, 32);
  const staff = { id: "staff", trackerAssigneeId: "alice", admin: true };
  let hash;
  const directory = {
    staff(command) {
      if (command.action === "list") return [staff];
      if (command.action === "telegram") {
        assert.equal(command.staffId, staff.id);
        hash = command.sessionHash;
        return staff;
      }
      if (command.action === "session" && command.hash === hash) return staff;
      return null;
    },
  };
  const env = {
    CABINET_SESSION_SECRET: "test-admin-key",
    CABINET_TASKS_PROJECTS: { get: (key) => (key === "at:team" ? team : null) },
    CABINET_ADMIN: { getByName: () => directory },
    CABINET_TASKS_AUTH: {
      fetch: async (request) => {
        const body = await request.json();
        if (request.url.endsWith("/login-code"))
          return Response.json({ challenge: body.userId + ".fixture" });
        if (body.code !== "012345") return Response.json({ error: "wrong_code" }, { status: 401 });
        return Response.json({ token: token("alice"), me: { id: "alice" } });
      },
    },
  };
  return { env, team, staff, token };
}
function requestFor(response) {
  const value = response.headers.get("set-cookie");
  assert.match(value, /HttpOnly/);
  return new Request("https://cantor.agency/api/admin/session", {
    headers: { cookie: value.split(";")[0] },
  });
}
test("Telegram login offers only authorized admins, OTP cannot grant a different account", async () => {
  const { env, staff } = fixture();
  const login = (body) => telegramLogin(body, env);
  const { people } = await (await login({ action: "people" })).json();
  assert.deepEqual(people, [
    { id: "owner", name: "owner" },
    { id: "alice", name: "alice" },
  ]);
  assert.equal((await login({ action: "code", userId: "bob" })).status, 403);
  const { challenge } = await (await login({ action: "code", userId: "alice" })).json();
  const verify = (challenge, code) => login({ action: "verify", challenge, code });
  assert.equal((await verify(challenge, "999999")).status, 401);
  assert.equal((await verify("owner.fixture", "012345")).status, 403);
  const success = await verify(challenge, "012345");
  assert.deepEqual(await success.json(), { role: "staff" });
  const req = requestFor(success);
  assert.equal((await telegramAdmin(req, env)).role, "staff");
  staff.admin = false;
  assert.equal(await telegramAdmin(req, env), null);
});
test("SSO requires exact signed token, team access version and administrator status", async () => {
  const { env, team, token, staff } = fixture();
  const signIn = (token) => telegramLogin({ action: "sso", token }, env);
  assert.equal((await signIn(token("owner") + "extra")).status, 401);
  assert.equal((await signIn(token("bob"))).status, 401);
  staff.revokedAt = 1;
  assert.equal((await signIn(token("alice"))).status, 401);
  const req = requestFor(await signIn(token("owner")));
  assert.deepEqual(await telegramAdmin(req, env), { role: "owner" });
  team.users[0].v++;
  assert.equal(await telegramAdmin(req, env), null);
  assert.equal((await signIn(token("owner"))).status, 401);
});
