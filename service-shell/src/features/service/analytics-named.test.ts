import test from "node:test";
import assert from "node:assert/strict";
import { refreshPreviewRows } from "./data.ts";
import { demoCrm } from "./crm-demo.ts";
import { buildAnalytics } from "./analytics-model.ts";
import { setPreviewData } from "./preview-data.ts";

test("named analytics displays listing totals independently of daily account totals", () => {
  const from = "2026-12-01",
    to = "2026-12-02";
  const baseAd = {
    title: "Listing",
    city: "Москва",
    price: 0,
    status: "active",
    url: "",
    description: null,
  };
  setPreviewData(
    {
      workspaceId: "000000000101",
      tutor: "Fixture",
      subject: "",
      readAt: "2026-12-03",
      catalogAt: null,
      chatsAt: null,
      daily: [],
      chats: [],
      ads: [
        { id: "1", ...baseAd },
        { id: "2", ...baseAd },
      ],
      accountDaily: [
        { date: from, shows: 50, views: 20, contacts: 6, spendRub: 30 },
        { date: to, shows: 40, views: 18, contacts: 3, spendRub: 25 },
      ],
      adMetrics: {
        from,
        to,
        items: [{ adId: "1", shows: 10, views: 0, contacts: null, spendRub: 2 }],
      },
    },
    "",
  );
  refreshPreviewRows();
  const inputs = { from, to, crm: demoCrm };
  const all = buildAnalytics(inputs);
  assert.equal(all.totals.shows, 90);
  assert.equal(all.byAd.find(({ id }) => id === "1")?.shows, 10);
  assert(Number.isNaN(all.byAd.find(({ id }) => id === "2")?.shows));
  assert(Number.isNaN(all.byCity.find(({ id }) => id === "Москва")?.shows));
  const selected = buildAnalytics({ ...inputs, adId: "1" });
  assert.equal(selected.totals.views, 0);
  assert(Number.isNaN(selected.totals.contacts));
  assert.equal(selected.periodTotalsOnly, true);
  assert.equal(selected.coverage.daysWithData, 0);
  assert(Number.isNaN(buildAnalytics({ ...inputs, adId: "1", from: to }).totals.shows));
});

test("reconciled sparse reports rank cities and retain exact preset dates", () => {
  const from = "2026-12-01",
    to = "2026-12-02";
  const ad = {
    title: "Физика",
    city: "Казань",
    price: 10,
    status: "active",
    url: "",
    description: null,
  };
  const day = { shows: 100, views: 10, contacts: 2, spendRub: 30 };
  setPreviewData(
    {
      workspaceId: "example",
      tutor: "Test",
      subject: "",
      readAt: to,
      catalogAt: null,
      chatsAt: null,
      ads: [
        { ...ad, id: "1" },
        { ...ad, id: "2" },
      ],
      daily: [],
      chats: [],
      accountDaily: [
        { date: from, ...day },
        { date: to, ...day },
      ],
      adMetrics: {
        from,
        to,
        items: [{ adId: "1", shows: 200, views: 20, contacts: 4, spendRub: 60 }],
      },
      periods: [{ from: to, to, items: [{ adId: "1", ...day }] }],
    },
    "",
  );
  refreshPreviewRows();
  const inputs = { from, to, crm: demoCrm };
  assert.equal(buildAnalytics(inputs).byCity[0].contacts, 4);
  assert.equal(buildAnalytics({ ...inputs, from: to, city: "Казань" }).totals.views, 10);
  assert.ok(Number.isNaN(buildAnalytics({ ...inputs, to: from, city: "Казань" }).totals.views));
});
