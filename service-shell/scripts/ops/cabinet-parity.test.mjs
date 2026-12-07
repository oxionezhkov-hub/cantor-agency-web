import test from "node:test";
import assert from "node:assert/strict";
import { readListingStatistics } from "./cabinet-source.mjs";
import { readLinkedFeed } from "./cabinet-linked-feed.mjs";

test("listing metrics only cover requested cabinet ids and preserve missing versus zero", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.avito.ru/stats/v2/accounts/201/items");
    const query = JSON.parse(options.body);
    assert.deepEqual(query.filter.itemIDs, [1, 2]);
    assert.deepEqual([query.dateFrom, query.dateTo], ["2026-11-19", "2026-12-02"]);
    return Response.json({
      result: {
        groupings: [
          {
            id: 1,
            metrics: [
              { slug: "views", value: 0 },
              { slug: "impressions", value: 7 },
            ],
          },
          { id: 3, metrics: [{ slug: "views", value: 12 }] },
        ],
      },
    });
  };
  try {
    assert.deepEqual(
      await readListingStatistics(
        { CABINET_SOURCE_MODE: "avito" },
        { value: "synthetic" },
        "201",
        ["1", "2"],
        new Date("2026-12-03T12:00:00Z").getTime(),
      ),
      {
        from: "2026-11-19",
        to: "2026-12-02",
        items: [{ adId: "1", shows: 7, views: 0, contacts: null, spendRub: null }],
      },
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("linked table matches the saved Avito account and sanitizes feed statistics", async () => {
  const records = {
    "feed:project-one": {
      slug: "project-one",
      sheetId: "synthetic-sheet-first",
      avitoAccountId: "aaa",
      enabled: true,
      secret: "restricted",
    },
    "feed:project-two": {
      slug: "project-two",
      sheetId: "synthetic-sheet-other",
      avitoAccountId: "bbb",
      enabled: true,
      secret: "restricted",
    },
    "feedstat:project-one": {
      ads: 12,
      problems: [{ row: 2, msg: "restricted" }],
      yandexToken: "restricted",
    },
  };
  const store = {
    list: async () => ({
      keys: [{ name: "feed:project-one" }, { name: "feed:project-two" }],
      list_complete: true,
    }),
    get: async (name) => records[name],
  };
  const data = await readLinkedFeed(store, "aaa");
  assert(data.sheetUrl.includes("synthetic-sheet-first"));
  assert.equal(data.adCount, 12);
  assert.equal(await readLinkedFeed(store, "unknown"), null);
  assert(!JSON.stringify(data).includes("restricted"));
});
