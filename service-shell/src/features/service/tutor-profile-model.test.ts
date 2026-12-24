import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseTutorProfileImport,
  prefillTutorProfile,
  TUTOR_IMPORT_MAX_BYTES,
} from "./tutor-profile-model.ts";

test("prefill uses structured sources and leaves unsupported fields empty", () => {
  const snapshot: {
    subject: string;
    ads: { city: string; price: number; attributes: Record<string, string> }[];
  } = {
    subject: "Русский язык",
    ads: [
      { city: "Москва", price: 1000, attributes: { "Формат занятий": "Онлайн" } },
      { city: "Тверь", price: 2000, attributes: { "Формат обучения": "Онлайн" } },
    ],
  };
  assert.deepEqual(prefillTutorProfile(snapshot), {
    subject: "Русский язык",
    formats: "Онлайн",
    cases: "",
    geography: "",
    terms: "",
  });
  assert.equal(
    prefillTutorProfile({
      ...snapshot,
      ads: [
        ...snapshot.ads,
        { city: "Омск", price: 2500, attributes: { "Формат занятий": "Очно" } },
      ],
    }).formats,
    "",
  );
});

test("preview parses bounded UTF-8 text and two-column tables as plain text", () => {
  assert.deepEqual(
    parseTutorProfileImport(
      "Профиль.TXT",
      "\uFEFFПредмет: Русский язык\r\nКейсы: Первый\r\nВторой",
    ),
    { subject: "Русский язык", cases: "Первый\nВторой" },
  );
  assert.deepEqual(
    parseTutorProfileImport(
      "profile.csv",
      'Поле;Значение\nПредмет;"Русский язык; ЕГЭ"\nКейсы;"Было ""три""\nСтало пять"\nГеография;',
    ),
    { subject: "Русский язык; ЕГЭ", cases: 'Было "три"\nСтало пять' },
  );
  assert.deepEqual(parseTutorProfileImport("profile.tsv", "форматы\tОнлайн"), {
    formats: "Онлайн",
  });
  assert.deepEqual(parseTutorProfileImport("profile.txt", "Условия: <img src=x>"), {
    terms: "<img src=x>",
  });
});

test("preview rejects invalid imports without returning partial changes", () => {
  assert.throws(() => parseTutorProfileImport("profile.xlsx", "Предмет: Русский"));
  assert.throws(() => parseTutorProfileImport("profile.csv", 'Формат,"незакрытые кавычки'));
  assert.throws(() => parseTutorProfileImport("profile.csv", "Предмет,Русский,лишняя ячейка"));
  assert.throws(() =>
    parseTutorProfileImport("profile.tsv", "subject\tРусский\nНезнакомое поле\tДа"),
  );
  assert.throws(() =>
    parseTutorProfileImport("profile.txt", "Предмет: Русский\nsubject: Математика"),
  );
  assert.throws(() => parseTutorProfileImport("profile.txt", "Предмет: " + "x".repeat(501)));
  assert.throws(() =>
    parseTutorProfileImport("profile.txt", "Предмет: " + "я".repeat(TUTOR_IMPORT_MAX_BYTES / 2)),
  );
  assert.throws(() => parseTutorProfileImport("profile.txt", "Предмет: \u0000"));
});
