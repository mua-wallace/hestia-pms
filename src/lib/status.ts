import type { DateOnly } from "./time.ts";

export const STAY_STATUSES = ["confirmed", "checked_in", "checked_out", "cancelled", "no_show"] as const;
export type StayStatus = (typeof STAY_STATUSES)[number];

/** What Hestia's front-office badge understands (reservations.front_office_status). */
export type FrontOfficeStatus = "Arrival" | "Departure" | "Stayover" | "Turndown";

export type Clock = { today: DateOnly; time: string; turndownFrom: string };
type Stay = { arrival: DateOnly; departure: DateOnly; status: StayStatus };

/**
 * What the room needs from housekeeping because of this stay, now:
 * - Departure: the guest leaves today (and after they have left, the room still needs its departure clean).
 * - Arrival: the guest arrives today, or is due and not here yet.
 * - Turndown: the guest is in, stays tonight, and it is turndown time.
 * - Stayover: the guest is in and stays tonight.
 * Null: nothing today (a future stay, or one that is closed).
 */
export function frontOfficeStatus(stay: Stay, clock: Clock): FrontOfficeStatus | null {
  const { today, time, turndownFrom } = clock;
  if (stay.status === "cancelled" || stay.status === "no_show") return null;
  if (stay.status === "checked_out") return stay.departure >= today ? "Departure" : null;
  if (stay.departure < today) return null;
  if (stay.departure === today) return "Departure";
  if (stay.status === "confirmed") return stay.arrival <= today ? "Arrival" : null;
  // Checked in and staying tonight.
  if (time >= turndownFrom) return "Turndown";
  return stay.arrival === today ? "Arrival" : "Stayover";
}

/** The front desk's lists for the day. */
export type DeskList = "arrivals" | "in_house" | "departures" | "upcoming" | "closed";

export function deskList(stay: Stay, today: DateOnly): DeskList {
  if (stay.status === "cancelled" || stay.status === "no_show") return "closed";
  if (stay.status === "checked_out") return stay.departure >= today ? "departures" : "closed";
  if (stay.departure <= today && stay.status === "checked_in") return "departures";
  if (stay.status === "checked_in") return "in_house";
  if (stay.arrival <= today) return stay.departure <= today ? "departures" : "arrivals";
  return "upcoming";
}

/** Which moves the front desk may make from a status. */
export const MOVES: Record<StayStatus, StayStatus[]> = {
  confirmed: ["checked_in", "cancelled", "no_show"],
  checked_in: ["checked_out"],
  checked_out: [],
  cancelled: [],
  no_show: [],
};
