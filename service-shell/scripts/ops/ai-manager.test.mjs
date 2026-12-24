import test from "node:test";
import assert from "node:assert/strict";
import { aiManager } from "./ai-manager.mjs";
test("settings read only allowlisted source fields and generation uses only AI binding", async () => {
  let run = 0;
  const env = {
    DEMO_AVITO: {
      get: async () => ({ system: "Настройки", knowledge: "База", apiKey: "never exposed" }),
    },
    AI: {
      run: async (model, input) => {
        run++;
        assert.match(input.messages[0].content, /База/);
        return { response: "Когда Вам удобно встретиться?" };
      },
    },
  };
  const get = await aiManager(new Request("https://test/api/demo/ai-manager"), env, {}),
    d = await get.json();
  assert.equal(JSON.stringify(d).includes("never exposed"), false);
  const r = await aiManager(
    new Request("https://test/api/demo/ai-manager", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        settings: d.settings,
        messages: [{ role: "user", content: "Здравствуйте" }],
      }),
    }),
    env,
    {},
  );
  assert.equal(r.status, 200);
  assert.equal(run, 2);
  const bad = await aiManager(
    new Request("https://test/api/demo/ai-manager", {
      method: "POST",
      body: JSON.stringify({ settings: { ...d.settings, model: "foreign" }, messages: [] }),
    }),
    env,
    {},
  );
  assert.equal(bad.status, 400);
  assert.equal(run, 2);
});

test("protected drafts use separate profile facts and approved answers and surface uncertainty", async () => {
  const calls = [];
  const env = {
    DEMO_AVITO: { get: async () => ({}) },
    AI: {
      run: async (_model, input) => {
        calls.push(input.messages[0].content);
        return { response: "[[NEEDS_TUTOR]]" };
      },
    },
  };
  const get = await aiManager(new Request("https://test/api/demo/ai-manager"), env, {});
  const { settings } = await get.json();
  const response = await aiManager(
    new Request("https://test/api/demo/ai-manager", {
      method: "POST",
      body: JSON.stringify({
        settings: {
          ...settings,
          knowledge: "Запись преподавателя",
          slots: "Свободные окна не указаны.",
        },
        messages: [{ role: "user", content: "Необычный вопрос" }],
        tutorProfile: JSON.stringify([{ label: "Предмет", value: "Профильный факт" }]),
        approvedAnswers: JSON.stringify({
          question: "Другой вопрос",
          approvedAnswer: "Согласованный ответ",
        }),
        reviewOnUnknown: true,
      }),
    }),
    env,
    {},
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "[[NEEDS_TUTOR]]");
  assert.equal(calls.length, 1);
  assert.match(
    calls[0],
    /Запись преподавателя[\s\S]*ручная база знаний выше имеет приоритет[\s\S]*Профильный факт/,
  );
  assert.match(calls[0], /Согласованный ответ/);
  assert.match(calls[0], /Свободные окна не указаны/);
});
