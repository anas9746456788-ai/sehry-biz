import assert from "node:assert/strict";
import test from "node:test";
import { dashboardDates, parseDashboardScope } from "../lib/dashboard";

test("dashboard calendar uses Riyadh dates across UTC and month boundaries", () => {
  const before = dashboardDates(new Date("2026-03-31T20:59:59Z"));
  const after = dashboardDates(new Date("2026-03-31T21:00:00Z"));
  assert.equal(before.today.toISOString(), "2026-03-31T00:00:00.000Z");
  assert.equal(after.today.toISOString(), "2026-04-01T00:00:00.000Z");
  assert.equal(after.monthStart.toISOString(), "2026-04-01T00:00:00.000Z");
  assert.equal(after.nextMonth.toISOString(), "2026-05-01T00:00:00.000Z");
  assert.equal(after.orangeEnd.toISOString(), "2026-04-05T00:00:00.000Z");
  assert.equal(after.yellowEnd.toISOString(), "2026-04-17T00:00:00.000Z");
});

test("dashboard accepts only the three VAT scopes", () => {
  assert.equal(parseDashboardScope(null), "all");
  assert.equal(parseDashboardScope("slot1"), "slot1");
  assert.equal(parseDashboardScope("slot2"), "slot2");
  assert.throws(() => parseDashboardScope("1"));
  assert.throws(() => parseDashboardScope(""));
});
