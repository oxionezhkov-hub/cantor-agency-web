import test from "node:test";
import assert from "node:assert/strict";
import { cabinetApi, ownerSignature } from "./cabinet-admin.mjs";

test("owner lists verified active tracker connections and only an explicit click starts import", async () => {
  const calls = [];
  const active = "aaaaaaaaaaaa";
  const previous = "bbbbbbbbbbbb";
  const unrelated = "cccccccccccc";
  const account = (id) => ({
    id,
    name: "Имя кабинета",
    userId: "123",
    clientId: "private",
    clientSecret: "private",
  });
  const projects = [
    { id: "linked", name: "Текущий проект", avitoAccountId: active, note: "private" },
    { id: "archived", name: "Старый проект", avitoAccountId: unrelated, inactive: true },
    { id: "unlinked", name: "Без кабинета" },
  ];
  const env = {
    CABINET_SOURCE_MODE: "avito",
    CABINET_LOGIN_LIMIT: { limit: async () => ({ success: true }) },
    CABINET_SESSION_SECRET: "owner-test-secret",
    CABINET_LEGACY_ACCOUNT_IDS: previous,
    CABINET_TASKS_OWNER_ACTIVATION: "enabled",
    CABINET_TASKS_PROJECTS: {
      list: async () => ({
        keys: projects.map(({ id }) => ({ name: `project:${id}` })),
        list_complete: true,
      }),
      get: async (name) => {
        if (name === "at:owners") return { linked: { userId: "staff-stanislav" } };
        if (name === "at:team")
          return {
            secret: "test-team",
            users: [
              { id: "oleg", active: true, tgId: "12", v: 1, role: "owner" },
              { id: "staff-stanislav", name: "Станислав", active: true },
            ],
          };
        return projects.find(({ id }) => name === `project:${id}`);
      },
    },
    CABINET_LEGACY_ACCOUNTS: { get: async (name) => account(name.slice(8)) },
    CABINET_ADMIN: {
      getByName: () => ({
        staff: async () => [],
        connections: async () => [],
        connection: async () => null,
        summary: async () => null,
        activate: async (metadata) => {
          calls.push(metadata.id);
          return { cabinet: { id: metadata.id } };
        },
      }),
    },
  };
  const make = (path, body, cookie) =>
    new Request("https://test.invalid/api/admin/" + path, {
      method: body ? "POST" : "GET",
      headers: { ...(body && { "content-type": "application/json" }), ...(cookie && { cookie }) },
      ...(body && { body: JSON.stringify(body) }),
    });
  assert.equal((await cabinetApi(make("cabinets"), env)).status, 401);
  const signature = await ownerSignature("s:oleg.1", "test-team");
  const auth = await cabinetApi(
    make("login", { action: "sso", token: "oleg.1." + signature.slice(0, 32) }),
    env,
  );
  const cookie = auth.headers.get("set-cookie").split(";")[0];
  const response = await cabinetApi(make("cabinets", null, cookie), env);
  const inventory = await response.json();
  assert.deepEqual(new Set(inventory.accounts.map(({ id }) => id)), new Set([active, previous]));
  assert.equal(inventory.accounts.find(({ id }) => id === active).name, "Текущий проект");
  assert.deepEqual(inventory.unlinkedProjects, [
    { projectId: "unlinked", name: "Без кабинета", status: "unlinked" },
  ]);
  assert.deepEqual(inventory.archivedProjects, [
    { projectId: "archived", name: "Старый проект", linked: true },
  ]);
  assert(!JSON.stringify(inventory).includes("private"));
  assert.equal(inventory.accounts[0].manager, "Станислав");
  const onlyManaged = {
    ...env,
    CABINET_MANAGED_ONLY: "enabled",
  };
  const filtered = await (await cabinetApi(make("cabinets", null, cookie), onlyManaged)).json();
  assert.deepEqual(
    filtered.accounts.map(({ id }) => id),
    [active],
  );
  assert.deepEqual(filtered.archivedProjects, inventory.archivedProjects);
  assert.deepEqual(filtered.unlinkedProjects, []);
  assert.equal(
    (await cabinetApi(make(`cabinets/${previous}/activate`, {}, cookie), onlyManaged)).status,
    403,
  );

  assert.deepEqual(calls, []);
  assert.equal(
    (await cabinetApi(make(`cabinets/${unrelated}/activate`, {}, cookie), env)).status,
    404,
  );
  assert.equal(
    (
      await cabinetApi(make(`cabinets/${active}/activate`, {}, cookie), {
        ...env,
        CABINET_TASKS_OWNER_ACTIVATION: "",
      })
    ).status,
    403,
  );
  assert.equal(
    (await cabinetApi(make(`cabinets/${active}/activate`, {}, cookie), env)).status,
    200,
  );
  assert.deepEqual(calls, [active]);
});
