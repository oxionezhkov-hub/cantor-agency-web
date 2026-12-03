import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adPrice,
  briefQuestions,
  checkBriefAnswer,
  draftFromBrief,
  splitAdCities,
  startAdBrief,
} from "./ad-brief-model.ts";
import { adVariants, checkAdVariants } from "./ad-assistant-model.ts";

const profile = {
  subject: " Русский язык ",
  formats: "Онлайн",
  cases: "Личный кейс",
  geography: "Казань",
  terms: "От 1800 ₽",
};

test("the guided brief only pre-fills profile facts that apply directly to the ad", () => {
  const brief = startAdBrief(profile);
  assert.equal(brief.subject, "Русский язык");
  assert.equal(brief.formats, "Онлайн");
  assert.deepEqual(
    briefQuestions.filter((item) => !brief[item.key]).map((item) => item.key),
    ["goal", "cities", "price", "details"],
  );
  for (const value of ["", " ", "от 1800 ₽", "1e10", "0", "1800–2300", "1 8 0 0"]) {
    assert.ok(checkBriefAnswer("price", value), value);
  }
  assert.equal(adPrice("1 800,50 ₽"), 1800.5);
  assert.deepEqual(splitAdCities("Казань; Самара\nСамара"), ["Казань", "Самара"]);
  assert.ok(checkBriefAnswer("cities", ",; ,"));
  assert.equal(checkBriefAnswer("details", ""), "");
});

test("a draft can be prepared and checked without generation or private materials", () => {
  const draft = draftFromBrief({
    ...startAdBrief(profile),
    cities: "Самара",
    price: "1 800",
    goal: "Девятиклассники, подготовка к ОГЭ",
    details: "",
  });
  assert.equal(draft.title, "Репетитор — Русский язык");
  assert.match(draft.text, /ОГЭ/u);
  assert.match(draft.text, /Онлайн/u);
  assert.doesNotMatch(draft.text, /Личный кейс|Казань|От 1800/u);
  assert.deepEqual(draft.photos, []);
  const cities = splitAdCities(draft.cities);
  assert.deepEqual(
    checkAdVariants(draft.title, adVariants(draft.text, cities), adPrice(draft.price), cities, [])
      .errors,
    [],
  );
});

test("validation considers the rendered title for each city", () => {
  const title = "Репетитор по русскому языку для ОГЭ, {город}";
  const text = "Подготовимся к экзамену.";
  const cities = ["Омск", "Комсомольск-на-Амуре"];
  const checks = checkAdVariants(title, [text, text], 1000, cities, [
    { title: "Репетитор по русскому языку для ОГЭ, Омск", text: "", city: "Омск" },
  ]);
  assert.match(checks.errors[0], /50 символов/u);
  assert.ok(checks.warnings.some((warning) => warning.includes("Омск")));
});
