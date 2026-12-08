import test from "node:test";
import assert from "node:assert/strict";
import {
  parseOwnedFeedRows,
  joinOwnedFeedRows,
  FEED_XML_BYTES,
} from "./cabinet-owned-feed-rows.mjs";
const xml = `<?xml version="1.0"?><Ads><Ad><id>row-one</id><AvitoId>201</AvitoId><Title>Один</Title><Description><![CDATA[<p>Текст & полезный</p><Ad><AvitoId>999</AvitoId></Ad>]]></Description><SubjectOrSpecialty>Математика</SubjectOrSpecialty><Format><Option>Онлайн</Option><Option>Очно</Option></Format><TeacherEducation>Университет</TeacherEducation><Images><Image url="https://example.test/a?x=1&amp;y=2"/></Images></Ad></Ads>`;
test("quote/CDATA aware rows preserve actual marketing description and structured fields", () => {
  const p = parseOwnedFeedRows(xml);
  assert.equal(p.rows.length, 1);
  assert.equal(p.rows[0].avitoId, "201");
  assert(p.rows[0].description.includes("<Ad>"));
  assert.equal(p.rows[0].imageUrls[0], "https://example.test/a?x=1&y=2");
  assert.equal(p.rows[0].subjects, "Математика");
  assert(p.rows[0].formats.includes("Онлайн\nОчно"));
  assert.equal(p.rows[0].education, "Университет");
  assert.equal(p.coverage.complete, true);
});
test("exact owned catalog and explicit IDs; no title/feed numeric ID inference", () => {
  const p = parseOwnedFeedRows(xml);
  assert.equal(joinOwnedFeedRows(p, "tenant", ["201"]).rows.length, 1);
  assert.equal(joinOwnedFeedRows(p, "tenant", ["202"]).rows.length, 0);
  const other = parseOwnedFeedRows(xml.replace("<AvitoId>201</AvitoId>", ""));
  assert.equal(joinOwnedFeedRows(other, "tenant", ["201"]).rows.length, 0);
  const mapping = {
    accountId: "tenant",
    source: "official-autoload-report",
    observedAt: "2026-12-07",
    byFeedId: { "row-one": "201" },
  };
  assert.equal(joinOwnedFeedRows(other, "tenant", ["201"], mapping).rows.length, 1);
  assert.equal(joinOwnedFeedRows(other, "other", ["201"], mapping).rows.length, 0);
  assert.equal(
    joinOwnedFeedRows(p, "tenant", ["201", "202"], { ...mapping, byFeedId: { "row-one": "202" } })
      .rows.length,
    0,
  );
});
test("malformed/DTD/duplicate fields and duplicate mapped listings fail closed", () => {
  for (const bad of [
    xml.replace("</Ads>", ""),
    xml.replace("<Ads>", "<!DOCTYPE x><Ads>"),
    xml.replace("<id>row-one</id>", "<id>a</id><id>b</id>"),
    xml.replace('url="https://example.test/a?x=1&amp;y=2"', "url=https://example.test"),
  ])
    assert.equal(parseOwnedFeedRows(bad).rows.length, 0);
  const duplicate = parseOwnedFeedRows(
    xml.replace("</Ads>", xml.match(/<Ad>[\s\S]*<\/Ad>/)[0] + "</Ads>"),
  );
  assert.equal(joinOwnedFeedRows(duplicate, "tenant", ["201"]).rows.length, 0);
});
test("bytes, nesting and per-row image caps are bounded and disclosed", () => {
  assert.equal(
    parseOwnedFeedRows(" ".repeat(FEED_XML_BYTES + 1)).coverage.reason,
    "feed_xml_budget",
  );
  const images = Array.from(
    { length: 13 },
    (_, i) => `<Image url="https://example.test/${i}"/>`,
  ).join("");
  const p = parseOwnedFeedRows("<Ads><Ad><id>a</id><Images>" + images + "</Images></Ad></Ads>");
  assert.equal(p.rows[0].imageUrls.length, 10);
  assert.equal(p.rows[0].reportedImageCount, 13);
  assert.equal(p.coverage.complete, false);
});

test("repeated unused category metadata does not discard an otherwise valid row", () => {
  const { rows, coverage } = parseOwnedFeedRows(
    "<Ads><Ad><Id>own-1</Id><ServiceType>A</ServiceType><ServiceType>B</ServiceType><AvitoId>12</AvitoId></Ad></Ads>",
  );
  assert.equal(coverage.complete, true);
  assert.equal(rows[0].avitoId, "12");
});
