import test from "node:test";
import assert from "node:assert/strict";
import {
  cabinetProfilePatch,
  confirmedProfileContext,
  projectPublishedTutorAds,
  projectTutorProfile,
  savedLegacyTutorProfile,
} from "./cabinet-tutor-context.mjs";
import { cabinetApi, digest } from "./cabinet-admin.mjs";
import { readVerifiedAiHistory } from "./cabinet-ai-settings.mjs";

test("saved profile edits take precedence, including an explicit clear", () => {
  const saved = { fields: { subject: "", cases: "Ручной кейс" }, updatedAt: 123 };
  const profile = projectTutorProfile(
    { subject: "Исторический предмет", formats: "Онлайн" },
    saved,
  );
  assert.equal(profile.fields.subject, "");
  assert.equal(profile.fields.formats, "Онлайн");
  assert.equal(profile.sources.subject, "manual");
  assert.equal(profile.sources.formats, "saved-profile");
  assert.equal(profile.sources.terms, null);
  assert.deepEqual(
    confirmedProfileContext(profile.fields).map(({ value }) => value),
    ["Онлайн", "Ручной кейс"],
  );
  assert.deepEqual(cabinetProfilePatch({ subject: " Новый предмет " }), {
    subject: "Новый предмет",
  });
  assert.equal(cabinetProfilePatch({ secrets: "Случайная строка" }), null);
  assert.equal(cabinetProfilePatch({ subject: "\u0000" }), null);
});

test("advertised titles and cities remain separate from confirmed tutor fields", () => {
  const source = projectPublishedTutorAds(
    [
      { title: "Занятия", city: "Омск", status: "active", price: 1800, secret: "hidden" },
      { title: "Занятия", city: "Омск", status: "active" },
      { title: "Занятия", city: "Уфа", status: "active" },
      { title: "Устаревшее объявление", city: "Казань", status: "archived" },
    ],
    "2026-12-01",
  );
  assert.deepEqual(source, {
    activeCount: 3,
    examples: [
      { title: "Занятия", city: "Омск" },
      { title: "Занятия", city: "Уфа" },
    ],
    observedAt: "2026-12-01",
  });
  assert.equal(projectTutorProfile(null, null).fields.geography, "");
});

test("the legacy materials lookup is fixed to its account and never substitutes another profile", async () => {
  const calls = [];
  const env = {
    CABINET_DOBRYNINA_MEDIA: {
      async get(key) {
        calls.push(key);
        return { subject: "Исторический профиль" };
      },
    },
  };
  assert.equal(await savedLegacyTutorProfile(env, "111111111111"), null);
  assert.equal(
    await savedLegacyTutorProfile({ ...env, CABINET_SOURCE_MODE: "synthetic" }, "6c974a5d5326"),
    null,
  );
  assert.deepEqual(await savedLegacyTutorProfile(env, "6c974a5d5326"), {
    subject: "Исторический профиль",
  });
  assert.deepEqual(calls, ["tutor-profile:6c974a5d5326:v1"]);
});

test("only the authorized cabinet profile is read or patched", async () => {
  const origin = "https://cabinet.test";
  const workspaceId = "111111111111";
  const session = "b".repeat(64);
  const expected = await digest(session);
  const calls = [];
  const env = {
    CABINET_ADMIN: {
      getByName(key) {
        assert.equal(key, `cabinet:${workspaceId}`);
        return {
          async tutorProfile(token, patch) {
            assert.equal(token, expected);
            calls.push(patch);
            return { profile: projectTutorProfile(null, { fields: patch }) };
          },
        };
      },
    },
  };
  const request = (body, auth = true) =>
    cabinetApi(
      new Request(origin + "/api/cabinet/tutor-profile", {
        method: body ? "POST" : "GET",
        headers: {
          origin,
          "content-type": "application/json",
          ...(auth ? { cookie: `cantor_test_session=${workspaceId}.${session}` } : {}),
        },
        body: body && JSON.stringify(body),
      }),
      env,
    );
  assert.equal((await request(undefined, false)).status, 401);
  assert.equal(
    (await request({ workspaceId: "222222222222", fields: { subject: "Нельзя" } })).status,
    403,
  );
  assert.equal((await request(undefined)).status, 200);
  assert.equal((await request({ workspaceId, fields: { subject: "Свой предмет" } })).status, 200);
  assert.deepEqual(calls, [undefined, { subject: "Свой предмет" }]);
});

test("an active cabinet can resolve its own archived AI settings without a global fallback", async () => {
  const keys = [];
  const env = {
    CABINET_LEGACY_ACCOUNTS: {
      async get(key) {
        keys.push(key);
        if (key === "aisales:prompt:111111111111")
          return { knowledge: "База Альфа", private: "excluded" };
        return null;
      },
    },
  };
  assert.deepEqual(await readVerifiedAiHistory(env, "111111111111"), { knowledge: "База Альфа" });
  assert.equal(await readVerifiedAiHistory(env, "222222222222"), null);
  assert.equal(await readVerifiedAiHistory(env, "not-a-workspace"), null);
  assert.deepEqual(keys, ["aisales:prompt:111111111111", "aisales:prompt:222222222222"]);
});
