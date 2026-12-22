import { test } from "node:test";
import assert from "node:assert/strict";
import { ariValues, channexRate, dayAfter, flatRevision, runs } from "./channexAri.ts";

const n = (night: string, availability: number, rate: number | null, min_stay = 1, stop_sell = false) => ({ night, availability, rate, min_stay, stop_sell });
const ids = { property: "P", roomType: "RT", ratePlan: "RP" };

test("dates", () => {
  assert.equal(dayAfter("2026-12-31"), "2027-01-01");
  assert.equal(dayAfter("2028-02-28"), "2028-02-29");
});

test("rates as Channex takes them", () => {
  assert.equal(channexRate(120), "120.00");
  assert.equal(channexRate("99.5"), "99.50");
  assert.equal(channexRate(0), undefined);
  assert.equal(channexRate(null), undefined);
});

test("equal consecutive nights become one range", () => {
  const nights = [n("2026-12-23", 2, 120), n("2026-12-24", 2, 120), n("2026-12-25", 1, 150), n("2026-12-26", 1, 150), n("2026-12-27", 1, 150)];
  const v = ariValues(ids, nights);
  assert.deepEqual(v.availability, [
    { property_id: "P", room_type_id: "RT", date_from: "2026-12-23", date_to: "2026-12-24", availability: 2 },
    { property_id: "P", room_type_id: "RT", date_from: "2026-12-25", date_to: "2026-12-27", availability: 1 },
  ]);
  assert.deepEqual(v.restrictions, [
    { property_id: "P", rate_plan_id: "RP", date_from: "2026-12-23", date_to: "2026-12-24", rate: "120.00", min_stay_arrival: 1, stop_sell: false },
    { property_id: "P", rate_plan_id: "RP", date_from: "2026-12-25", date_to: "2026-12-27", rate: "150.00", min_stay_arrival: 1, stop_sell: false },
  ]);
});

test("closed nights and nights without a price are stop-sell; a gap starts a new range", () => {
  const v = ariValues(ids, [n("2026-12-23", 1, 120, 2, true), n("2026-12-24", 1, null), n("2026-12-26", 1, null)]);
  assert.deepEqual(
    v.restrictions.map((r) => [r.date_from, r.date_to, r.rate ?? "-", r.min_stay_arrival, r.stop_sell]),
    [
      ["2026-12-23", "2026-12-23", "120.00", 2, true],
      ["2026-12-24", "2026-12-24", "-", 1, true],
      ["2026-12-26", "2026-12-26", "-", 1, true],
    ],
  );
  assert.equal(runs([n("2026-12-23", 1, 1), n("2026-12-25", 1, 1)], () => "same").length, 2);
});

test("feed items, JSON:API or flat", () => {
  assert.deepEqual(flatRevision({ id: "r1", type: "booking_revision", attributes: { status: "new", id: "ignored" } }), { status: "new", id: "r1" });
  assert.deepEqual(flatRevision({ id: "r2", status: "modified" }), { id: "r2", status: "modified" });
});
