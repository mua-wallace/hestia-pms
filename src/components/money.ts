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
