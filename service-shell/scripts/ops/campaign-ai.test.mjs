import { test } from "node:test";
import assert from "node:assert/strict";
import { campaignSuggestion } from "./campaign-ai.mjs";
const password = "test-only-password";
const digest = Buffer.from(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(password)),
).toString("hex");
const request = (body, auth = true, origin = "https://preview.test") =>
  new Request("https://preview.test/api/demo/campaign/suggest", {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      ...(auth ? { "x-demo-password": password } : {}),
    },
    body: JSON.stringify(body),
  });
const input = { facts: "Математика, онлайн, 5–9 классы.", title: "", text: "", count: 2 };
let calls = 0;
const env = {
  DEMO_PASSWORD_SHA256: digest,
  CAMPAIGN_LIMIT: { limit: async () => ({ success: true }) },
  AI: {
    run: async () => {
      calls++;
      return {
        response: JSON.stringify({
          variants: [
            { title: "Занятия математикой", text: "Математика онлайн для 5–9 классов." },
            { title: "Математика онлайн", text: "Занятия для учеников 5–9 классов." },
          ],
        }),
      };
    },
  },
};
test("AI route authenticates before inference and checks origin and input", async () => {
  assert.equal((await campaignSuggestion(request(input, false), env)).status, 401);
  assert.equal(
    (await campaignSuggestion(request(input, true, "https://other.test"), env)).status,
    403,
  );
  assert.equal((await campaignSuggestion(request({ ...input, count: 100 }), env)).status, 400);
  assert.equal(calls, 0);
});
test("AI validates response, propagates quota and never substitutes mock content", async () => {
  const r = await campaignSuggestion(request(input), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).variants.length, 2);
  assert.equal(
    (
      await campaignSuggestion(request(input), {
        ...env,
        CAMPAIGN_LIMIT: { limit: async () => ({ success: false }) },
      })
    ).status,
    429,
  );
  assert.equal(
    (
      await campaignSuggestion(request(input), {
        ...env,
        AI: { run: async () => ({ response: "invalid" }) },
      })
    ).status,
    502,
  );
});

test("guided draft keeps unknown settings unknown and image generation respects auth", async () => {
  const draft = {
    action: "draft",
    request: "Уроки русского онлайн",
    template: false,
    examples: [],
  };
  const guided = {
    ...env,
    AI: {
      run: async () => ({
        response: { title: "Уроки русского", text: "Онлайн-занятия.", cities: [], price: null },
      }),
    },
  };
  const response = await campaignSuggestion(request(draft), guided);
  assert.deepEqual((await response.json()).draft, {
    title: "Уроки русского",
    text: "Онлайн-занятия.",
    cities: [],
    price: null,
  });
  const image = { action: "image", title: "Русский язык", text: "Онлайн-занятия", style: "cream" };
  const visuals = {
    ...env,
    AI: {
      run: async (model) => {
        assert.match(model, /flux/);
        return { image: "/9j/2Q==" };
      },
    },
  };
  assert.equal((await campaignSuggestion(request(image, false), visuals)).status, 401);
  assert.equal(
    (await (await campaignSuggestion(request(image), visuals)).json()).image,
    "data:image/jpeg;base64,/9j/2Q==",
  );
});

test("template edits retain long untouched paragraphs and reject near-total shortening", async () => {
  const first = "Подготовка к ОГЭ по русскому языку.";
  const second = "На занятиях разбираем критерии, проверяем сочинения и ведём план подготовки. "
    .repeat(24)
    .trim();
  const last = "Напишите в Авито, чтобы обсудить подготовку.";
  const text = [first, second, last].join("\n\n");
  const input = {
    action: "draft",
    template: true,
    request: "Измени первую строку",
    examples: [{ title: "Русский язык", city: "Казань", price: 1500, text }],
  };
  const model = (edits) => ({
    ...env,
    AI: {
      run: async (_, config) => {
        assert.equal(JSON.parse(config.messages[1].content).paragraphs[1], second);
        return { response: { edits, cities: [], price: null } };
      },
    },
  });
  const edited = await campaignSuggestion(
    request(input),
    model([{ index: 0, text: "Готовлю к ОГЭ по русскому." }]),
  );
  assert.equal(edited.status, 200);
  assert.equal(
    (await edited.json()).draft.text,
    ["Готовлю к ОГЭ по русскому.", second, last].join("\n\n"),
  );
  assert.equal(
    (await campaignSuggestion(request(input), model([{ index: 1, text: "Готовлю к экзамену." }])))
      .status,
    502,
  );
});

test("named cabinets use separate limits and only their own guided inputs", async () => {
  const keys = [];
  const topics = [];
  const named = {
    CAMPAIGN_LIMIT: {
      limit: async ({ key }) => {
        keys.push(key);
        return { success: true };
      },
    },
    AI: {
      run: async (_model, payload) => {
        const topic = JSON.parse(payload.messages[1].content).request;
        topics.push(topic);
        return { response: { title: topic, text: "Занятия онлайн.", cities: [], price: null } };
      },
    },
  };
  const drafts = [
    { workspaceId: "111111111111", topic: "Геометрия" },
    { workspaceId: "222222222222", topic: "Биология" },
  ];
  for (const { workspaceId, topic } of drafts) {
    const data = { action: "draft", request: topic, template: false, examples: [] };
    const response = await campaignSuggestion(request(data, false), named, { workspaceId });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).draft.title, topic);
  }
  assert.deepEqual(keys, ["cabinet:111111111111", "cabinet:222222222222"]);
  assert.deepEqual(topics, ["Геометрия", "Биология"]);
  const absent = await campaignSuggestion(request({ action: "image" }, false), {}, drafts[0]);
  assert.equal(absent.status, 503);
});
