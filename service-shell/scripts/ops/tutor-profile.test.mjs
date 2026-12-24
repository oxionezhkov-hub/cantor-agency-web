import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./preview-worker.mjs";
import { imageSessionCookie } from "./demo-session.mjs";
import { readTutorProfile } from "./tutor-profile.mjs";

const origin = "https://preview.example";
const profile = { subject: "Русский язык", formats: "Онлайн", cases: "", geography: "", terms: "" };
const secret = "test-digest";
const fixture = () => {
  const values = new Map();
  return {
    values,
    env: {
      DEMO_PASSWORD_SHA256: secret,
      DEMO_DATA: {
        get: async (key) => JSON.parse(values.get(key) ?? "null"),
        put: async (key, value) => values.set(key, value),
      },
    },
  };
};
const put = (headers = {}, payload = profile) =>
  new Request(origin + "/api/demo/tutor-profile", {
    method: "PUT",
    headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });

test("profile storage accepts only scoped and bounded edits from an authenticated preview session", async () => {
  const { env, values } = fixture();
  const cookie = (await imageSessionCookie(secret)).split(";")[0];
  assert.equal((await worker.fetch(put(), env)).status, 401);
  assert.equal(
    (await worker.fetch(put({ cookie, origin: "https://elsewhere.example" }), env)).status,
    403,
  );
  assert.equal(
    (await worker.fetch(put({ cookie }, { ...profile, accountId: "other" }), env)).status,
    400,
  );
  assert.equal(
    (await worker.fetch(put({ cookie }, { ...profile, subject: "я".repeat(25000) }), env)).status,
    400,
  );
  assert.equal(
    (await worker.fetch(put({ cookie }, { ...profile, subject: "я".repeat(501) }), env)).status,
    400,
  );
  assert.equal(values.size, 0);
  assert.deepEqual(await readTutorProfile(env), { editable: true });

  const response = await worker.fetch(put({ cookie }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store, private");
  assert.deepEqual(await response.json(), profile);
  assert.deepEqual(await readTutorProfile(env), { editable: true, fields: profile });
  assert.equal(values.size, 1);
  assert.match([...values.keys()][0], /^tutor-profile:/);
});
