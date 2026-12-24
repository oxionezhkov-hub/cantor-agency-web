import test from "node:test";
import assert from "node:assert/strict";
import { analyticsMonth } from "./analytics-month.ts";

test("the analytics preset follows Moscow midnight and never crosses into the previous month", () => {
  const december = analyticsMonth(Date.parse("2026-12-31T20:59:59Z"));
  assert.equal(december.from, "2026-12-01");
  assert.equal(december.to, "2026-12-30");
  const january = analyticsMonth(Date.parse("2026-12-31T21:00:00Z"));
  assert.equal(january.from, "2027-01-01");
  assert.equal(january.to, january.from);
  assert.equal(january.yesterday, "2026-12-31");
  assert.equal(january.month, 0);
  assert.equal(january.year, 2027);
});
