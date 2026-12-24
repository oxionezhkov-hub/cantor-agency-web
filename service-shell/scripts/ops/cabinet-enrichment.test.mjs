import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { readAdvance, checkConnection } from "./cabinet-source.mjs";
import { historicalDobryninaMedia } from "./cabinet-media.mjs";
import { digest } from "./cabinet-admin.mjs";

test("wallet advance remains a separate official projection and public facts exclude auth data", async () => {
  const prior = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, method: options.method, body: options.body });
    return url.endsWith("balanceInfo")
      ? Response.json({ balance: -2500 })
      : Response.json({
          id: 101,
          name: "Тестовый профиль",
          profile_url: "https://www.avito.ru/user/profile",
          email: "hidden@example.test",
          phone: "hidden",
        });
  };
  try {
    const env = { CABINET_SOURCE_MODE: "avito" },
      token = { value: "fixture" };
    assert.deepEqual(await readAdvance(env, token), { rub: -25 });
    assert.deepEqual(await checkConnection(env, token, "101"), {
      displayName: "Тестовый профиль",
      profileUrl: "https://www.avito.ru/user/profile",
    });
    assert.deepEqual(calls[0], {
      url: "https://api.avito.ru/cpa/v3/balanceInfo",
      method: "POST",
      body: "{}",
    });
  } finally {
    globalThis.fetch = prior;
  }
});

test("historical media is accessible only for its verified tenant and matching ads", async () => {
  const snapshot = gzipSync(
    JSON.stringify({
      accountId: "6c974a5d5326",
      readAt: "2026-11-01",
      tutorAvatarUrl: "https://fixture.invalid/avatar",
      ads: [
        { id: "101", photos: ["https://fixture.invalid/ad"] },
        { id: "102", photos: ["https://fixture.invalid/unmatched"] },
      ],
    }),
  );
  let reads = 0;
  const env = {
    CABINET_DOBRYNINA_MEDIA: {
      get: async (key) => {
        reads++;
        assert.equal(key, "snapshot.gz");
        return snapshot;
      },
    },
  };
  assert.equal(await historicalDobryninaMedia(env, "64486165e886", ["101"], digest), null);
  assert.equal(reads, 0);
  const own = await historicalDobryninaMedia(env, "6c974a5d5326", ["101"], digest);
  assert.deepEqual(Object.keys(own.adPhotos), ["101"]);
  assert.match(own.avatarUrl, /^\/api\/cabinet\/media\?key=[a-f0-9]{64}$/);
  assert.equal(own.keys.length, 2);
  assert(!JSON.stringify(own).includes("fixture.invalid"));
});

test("AI setup seeds only confirmed facts and accepts editable tenant settings", async () => {
  const { initialCabinetAiSettings, normalizeCabinetAiSettings } =
    await import("./cabinet-ai-settings.mjs");
  const ai = initialCabinetAiSettings({
    displayName: "Свой профиль",
    profileUrl: "https://avito.ru/user/own/profile",
    phone: "private-contact",
    suggestions: ["unconfirmed"],
  });
  assert.match(ai.knowledge, /Свой профиль/);
  assert(!ai.knowledge.includes("private-contact") && !ai.knowledge.includes("unconfirmed"));
  assert.deepEqual(
    normalizeCabinetAiSettings({ ...ai, knowledge: "Своя правка" })?.knowledge,
    "Своя правка",
  );
  assert.equal(normalizeCabinetAiSettings({ ...ai, scripts: "{}" }), null);
});

test("historical AI reads one fixed key for the exact own cabinet", async () => {
  const { readVerifiedAiHistory, initialCabinetAiSettings, normalizeCabinetAiSettings } =
    await import("./cabinet-ai-settings.mjs");
  const calls = [];
  const env = {
    CABINET_DOBRYNINA_AI: {
      async get(key, format) {
        calls.push([key, format]);
        return {
          knowledge: "Историческая база тестового кабинета",
          system: "Проверенная инструкция",
          scripts: [{ title: "Диагностика", when: "Выбор окна", text: "Уточните время" }],
          slots: "Expired synthetic date",
          credential: "never serialized",
        };
      },
    },
  };
  assert.equal(await readVerifiedAiHistory(env, "aaaaaaaaaaaa"), null);
  assert.equal(
    await readVerifiedAiHistory({ ...env, CABINET_SOURCE_MODE: "synthetic" }, "6c974a5d5326"),
    null,
  );
  const history = await readVerifiedAiHistory(env, "6c974a5d5326");
  assert.deepEqual(calls, [["aisales:prompt:6c974a5d5326", "json"]]);
  assert.match(history.knowledge, /Историческая база/);
  assert.equal(history.slots, undefined);
  assert.equal(history.credential, undefined);
  assert.equal(initialCabinetAiSettings(null, history).mode, "manual");
  assert.deepEqual(normalizeCabinetAiSettings({ mode: "ai_approval" }, true), {
    mode: "ai_approval",
  });
  assert.equal(normalizeCabinetAiSettings({ mode: "unsolicited-send" }, true), null);
  assert.equal(
    normalizeCabinetAiSettings({ diagnosticWindows: [{ id: "p", startsAt: "2026-13-01" }] }, true),
    null,
  );
});

test("authenticated named cabinet generation sends scoped settings only to the AI binding", async () => {
  const { cabinetApi, digest } = await import("./cabinet-admin.mjs");
  const workspaceId = "111111111111";
  const session = "b".repeat(64);
  const expectedToken = await digest(session);
  const anchor = "https://cabinet.test";
  const requests = [];
  const saved = {
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    selfCheck: false,
    system: "Инструкция кабинета",
    knowledge: "Ручная база текущего кабинета",
    scripts: "[]",
    slots: "Это старый текст расписания",
    diagnosticWindows: [{ id: "own", startsAt: "2030-12-24T07:00:00.000Z" }],
    questions: [{ id: "q1", question: "Вопрос", answer: "Согласованный ответ" }],
  };
  const env = {
    CABINET_ADMIN: {
      getByName(name) {
        assert.equal(name, `cabinet:${workspaceId}`);
        return {
          async aiSettings(token, patch) {
            assert.equal(token, expectedToken);
            if (patch) Object.assign(saved, patch);
            return {
              settings: saved,
              profileContext: [{ field: "Предмет", value: "Профильное сведение" }],
            };
          },
        };
      },
    },
    AI: {
      async run(_model, payload) {
        requests.push(payload);
        return { response: "Черновик" };
      },
    },
    CABINET_AI_LIMIT: {
      async limit({ key }) {
        assert.equal(key, workspaceId);
        return { success: true };
      },
    },
  };
  const post = (path, input, authenticated = true) =>
    cabinetApi(
      new Request(anchor + path, {
        method: "POST",
        headers: {
          origin: anchor,
          "content-type": "application/json",
          ...(authenticated ? { cookie: `cantor_test_session=${workspaceId}.${session}` } : {}),
        },
        body: JSON.stringify(input),
      }),
      env,
    );
  const generation = {
    workspaceId,
    messages: [{ role: "user", content: "Есть время?" }],
    availableStarts: ["2030-12-24T07:00:00.000Z", "2030-12-28T07:00:00.000Z"],
    settings: { knowledge: "Подмена базы клиента" },
  };
  assert.equal((await post("/api/cabinet/ai-generate", generation, false)).status, 401);
  assert.equal(
    (await post("/api/cabinet/ai-generate", { ...generation, workspaceId: "222222222222" })).status,
    403,
  );
  assert.equal(
    (await post("/api/cabinet/ai-settings", { workspaceId, patch: { mode: "ai_approval" } }))
      .status,
    200,
  );
  assert.equal(saved.mode, "ai_approval");
  assert.equal(saved.knowledge, "Ручная база текущего кабинета");
  const response = await post("/api/cabinet/ai-generate", generation);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "Черновик");
  assert.equal(requests.length, 1);
  const prompt = requests[0].messages[0].content;
  assert.match(prompt, /Ручная база текущего кабинета[\s\S]*Профильное сведение/);
  assert.match(prompt, /24 декабря 2030/);
  assert.match(prompt, /Согласованный ответ/);
  assert.doesNotMatch(prompt, /Подмена базы клиента|28 декабря|старый текст расписания/);
});
