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

test("listing statistics include the saved catalog above the old 500-item cutoff", async () => {
  const prior = globalThis.fetch;
  globalThis.fetch = async (_, options) => {
    const query = JSON.parse(options.body);
    assert.equal(query.limit, 1000);
    assert.equal(query.filter.itemIDs.at(-1), 528);
    return Response.json({
      result: {
        groupings: [
          {
            id: 528,
            metrics: [
              { slug: "impressions", value: 9 },
              { slug: "views", value: 0 },
            ],
          },
        ],
      },
    });
  };
  try {
    const result = await readListingStatistics(
      { CABINET_SOURCE_MODE: "avito" },
      { value: "synthetic" },
      "201",
      Array.from({ length: 528 }, (_, index) => String(index + 1)),
    );
    assert.deepEqual(result.items, [
      { adId: "528", shows: 9, views: 0, contacts: null, spendRub: null },
    ]);
  } finally {
    globalThis.fetch = prior;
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

test("Moscow month covers all closed days and keeps the wallet window", async () => {
  const { trafficRange, listingCity } = await import("./cabinet-source.mjs");
  const now = Date.parse("2026-12-23T21:00:00Z");
  assert.deepEqual(trafficRange(now), { from: "2026-12-01", to: "2026-12-23" });
  assert.equal(trafficRange(now, 7).from, "2026-12-17");
  assert.equal(trafficRange(now, 1).from, "2026-12-23");
  assert.equal(trafficRange(Date.parse("2026-12-31T21:00Z")).from, "2026-12-18");
  assert.equal(
    listingCity({ address: "Московская обл., г.о. Красногорск, Красногорск, ул. Кирова" }),
    "Красногорск",
  );
  assert.equal(
    listingCity({
      address: "Ленинградская обл., Выборгский р-н, Выборгское городское поселение, Выборг",
    }),
    "Выборг",
  );
  assert.equal(listingCity({ address: { city: "Москва" } }), "Москва");
  assert.equal(listingCity({ address: "ул. Победы, 4" }), "");
});
