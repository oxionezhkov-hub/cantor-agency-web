import test from "node:test";
import assert from "node:assert/strict";
import { projectLinkedFeedTutorFacts } from "./cabinet-feed-tutor-facts.mjs";
import { readLinkedFeed } from "./cabinet-linked-feed.mjs";

const workspaceId = "111111111111";
const observedAt = "2026-12-07T10:00:00Z";
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Ads>
<Ad><Id>draft-123</Id><AvitoId>100</AvitoId>
<Description><![CDATA[Описание из фида<br />Вторая строка]]></Description>
<SubjectOrSpecialty><Option>Геометрия</Option><Option>Алгебра</Option></SubjectOrSpecialty>
<Format><Option>Онлайн</Option></Format>
<Price>2700</Price><TeacherEducation>Университет</TeacherEducation>
</Ad>
<Ad><Id>101</Id><Description>Похожий номер не является доказательством</Description>
<SubjectOrSpecialty>Геометрия</SubjectOrSpecialty><Format>Онлайн</Format>
</Ad>
<Ad><Id>foreign-1</Id><AvitoId>200</AvitoId>
<Description>Текст без подтверждённого объявления</Description></Ad>
</Ads>`;

test("linked feed provides advertised subject and format while exact Avito IDs determine descriptions", () => {
  const result = projectLinkedFeedTutorFacts(xml, workspaceId, observedAt, ["100", "101"]);
  assert.deepEqual(result.advertisedTutorFacts, {
    source: "linked-feed",
    observedAt,
    rows: 3,
    subjects: [
      { value: "Геометрия", rows: 2 },
      { value: "Алгебра", rows: 1 },
    ],
    formats: [{ value: "Онлайн", rows: 2 }],
  });
  assert.equal(result.descriptions.length, 1);
  assert.equal(result.descriptions[0].id, "100");
  assert.match(result.descriptions[0].text, /Описание из фида/);
  assert.doesNotMatch(JSON.stringify(result), /2700|Университет|Похожий номер|без подтверждённого/);
});

test("feed content reads only the verified linked account's active XML", async () => {
  const reads = [];
  const records = {
    "feed:allowed": {
      avitoAccountId: workspaceId,
      slug: "allowed",
      sheetId: "1111111111111111",
      enabled: true,
    },
    "feed:foreign": {
      avitoAccountId: "222222222222",
      slug: "foreign",
      sheetId: "2222222222222222",
      enabled: true,
    },
    "feedstat:allowed": { builtAt: observedAt },
    "feedxml:allowed": xml,
  };
  const store = {
    async list() {
      return { keys: [{ name: "feed:allowed" }, { name: "feed:foreign" }], list_complete: true };
    },
    async get(key) {
      reads.push(key);
      return records[key] ?? null;
    },
  };
  const result = await readLinkedFeed(store, workspaceId, ["100"]);
  assert.equal(result.descriptions.length, 1);
  assert.deepEqual(reads, ["feed:allowed", "feed:foreign", "feedstat:allowed", "feedxml:allowed"]);
  records["feed:allowed"].enabled = false;
  const disabled = await readLinkedFeed(store, workspaceId, ["100"]);
  assert.equal(disabled.descriptions, null);
  assert.equal(reads.filter((key) => key.startsWith("feedxml:")).length, 1);
});
