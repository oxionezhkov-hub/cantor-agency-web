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
