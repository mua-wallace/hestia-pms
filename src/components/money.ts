/** Where a booking came from, as the desk says it. */
export const SOURCES: [string, string][] = [
  ["front_desk", "Front desk"],
  ["walk_in", "Walk-in"],
  ["phone", "Phone"],
  ["email", "Email"],
  ["website", "Website (guest)"],
  ["booking_com", "Booking.com"],
  ["expedia", "Expedia"],
  ["airbnb", "Airbnb"],
  ["agent", "Travel agent"],
  ["other", "Other"],
];
export const sourceLabel = (s: string) => SOURCES.find(([k]) => k === s)?.[1] ?? s;

export const money = (n: number | null | undefined, currency?: string | null) =>
  n === null || n === undefined ? "—" : `${currency ? `${currency} ` : ""}${Number(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type Quote = {
  type_code: string;
  nights: number;
  currency: string;
  total: number | null;
  min_stay: number;
  closed_nights: string[];
  problem: string | null;
  per_night?: { night: string; price: number | null; closed: boolean }[];
};

/** A room's housekeeping status, as Hestia names it, in the desk's words. */
export type Housekeeping = "Dirty" | "InProgress" | "Cleaned" | "Inspected";
export const HK_LABEL: Record<Housekeeping, string> = { Dirty: "Dirty", InProgress: "Being cleaned", Cleaned: "Cleaned", Inspected: "Inspected" };
export const roomReady = (r: { housekeeping: Housekeeping; out_of_order: boolean }) => !r.out_of_order && (r.housekeeping === "Cleaned" || r.housekeeping === "Inspected");
