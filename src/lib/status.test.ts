import { test } from "node:test";
import assert from "node:assert/strict";
import { deskList, frontOfficeStatus } from "./status.ts";
import { addDays, hotelNow, nightsBetween } from "./time.ts";

const at = (time: string) => ({ today: "2026-12-18", time, turndownFrom: "18:00" });

test("arrival day: Arrival until the guest is in and it is turndown time", () => {
  const stay = { arrival: "2026-12-18", departure: "2026-12-20" };
  assert.equal(frontOfficeStatus({ ...stay, status: "confirmed" }, at("09:00")), "Arrival");
  assert.equal(frontOfficeStatus({ ...stay, status: "confirmed" }, at("19:00")), "Arrival");
  assert.equal(frontOfficeStatus({ ...stay, status: "checked_in" }, at("15:00")), "Arrival");
  assert.equal(frontOfficeStatus({ ...stay, status: "checked_in" }, at("18:00")), "Turndown");
});

test("in house: Stayover by day, Turndown from turndown time", () => {
  const stay = { arrival: "2026-12-16", departure: "2026-12-20", status: "checked_in" as const };
  assert.equal(frontOfficeStatus(stay, at("08:00")), "Stayover");
  assert.equal(frontOfficeStatus(stay, at("17:59")), "Stayover");
  assert.equal(frontOfficeStatus(stay, at("21:30")), "Turndown");
});

test("departure day: Departure before and after check-out, never turndown", () => {
  const stay = { arrival: "2026-12-15", departure: "2026-12-18" };
  assert.equal(frontOfficeStatus({ ...stay, status: "checked_in" }, at("07:00")), "Departure");
  assert.equal(frontOfficeStatus({ ...stay, status: "checked_in" }, at("20:00")), "Departure");
  assert.equal(frontOfficeStatus({ ...stay, status: "checked_out" }, at("12:00")), "Departure");
  // Left early: the room still needs its departure clean.
  assert.equal(frontOfficeStatus({ arrival: "2026-12-15", departure: "2026-12-21", status: "checked_out" }, at("12:00")), "Departure");
  assert.equal(frontOfficeStatus({ arrival: "2026-12-10", departure: "2026-12-17", status: "checked_out" }, at("12:00")), null);
});

test("future, late and closed stays", () => {
  assert.equal(frontOfficeStatus({ arrival: "2026-12-19", departure: "2026-12-21", status: "confirmed" }, at("12:00")), null);
  assert.equal(frontOfficeStatus({ arrival: "2026-12-17", departure: "2026-12-21", status: "confirmed" }, at("12:00")), "Arrival");
  assert.equal(frontOfficeStatus({ arrival: "2026-12-18", departure: "2026-12-21", status: "cancelled" }, at("12:00")), null);
  assert.equal(frontOfficeStatus({ arrival: "2026-12-18", departure: "2026-12-21", status: "no_show" }, at("12:00")), null);
});

test("desk lists", () => {
  const today = "2026-12-18";
  assert.equal(deskList({ arrival: today, departure: "2026-12-20", status: "confirmed" }, today), "arrivals");
  assert.equal(deskList({ arrival: today, departure: "2026-12-20", status: "checked_in" }, today), "in_house");
  assert.equal(deskList({ arrival: "2026-12-15", departure: today, status: "checked_in" }, today), "departures");
  assert.equal(deskList({ arrival: "2026-12-15", departure: today, status: "checked_out" }, today), "departures");
  assert.equal(deskList({ arrival: "2026-12-19", departure: "2026-12-20", status: "confirmed" }, today), "upcoming");
  assert.equal(deskList({ arrival: today, departure: "2026-12-20", status: "cancelled" }, today), "closed");
});

test("time helpers", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(nightsBetween("2026-12-30", "2027-01-02"), 3);
  assert.deepEqual(hotelNow("Europe/Zurich", new Date("2026-12-18T17:30:00Z")), { date: "2026-12-18", time: "18:30" });
  assert.deepEqual(hotelNow("Europe/Zurich", new Date("2026-12-18T23:30:00Z")), { date: "2026-12-19", time: "00:30" });
});
