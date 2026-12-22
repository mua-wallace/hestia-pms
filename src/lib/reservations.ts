import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PmsError } from "./errors";
import { list, must } from "./http";
import type { FrontOfficeStatus, StayStatus } from "./status";
import { addDays, hotelNow, type DateOnly } from "./time";

/*
 * Reading for the front desk. Every change goes through the database's
 * functions (supabase/migrations): pms_book, pms_edit, pms_move, pms_resend.
 * RLS shows each person only their own hotels.
 */

export { PmsError };

export type Guest = { id: number; full_name: string; email: string | null; phone: string | null };
export type Reservation = {
  id: number;
  reference: string;
  room: string | null;
  type_code: string;
  arrival: DateOnly;
  departure: DateOnly;
  eta: string | null;
  etd: string | null;
  adults: number;
  kids: number;
  status: StayStatus;
  front_office: FrontOfficeStatus | null;
  requests: string | null;
  channel: string;
  source_reference: string | null;
  total_price: number | null;
  currency: string | null;
  payment_note: string | null;
  checked_in_at: string | null;
  checked_out_at: string | null;
  updated_at: string;
  version: number;
  guests: Guest[];
};

export type Hotel = { id: string; name: string; slug: string; time_zone: string; check_in_from: string; check_out_by: string; turndown_from: string; webhook_url: string; currency: string };

const hm = (t: string | null) => (t ? t.slice(0, 5) : null);

const COLUMNS = "id, reference, room, type_code, arrival, departure, eta, etd, adults, kids, status, front_office, requests, channel, source_reference, total_price, currency, payment_note, checked_in_at, checked_out_at, updated_at, version, guests(id, full_name, email, phone, position)";

type Raw = Omit<Reservation, "guests"> & { guests: (Guest & { position: number })[] };
const toReservation = (r: Raw): Reservation => ({
  ...r,
  eta: hm(r.eta),
  etd: hm(r.etd),
  guests: [...r.guests].sort((a, b) => a.position - b.position).map(({ position: _, ...g }) => g),
});

export async function hotel(sb: SupabaseClient, property: string): Promise<Hotel> {
  const h = must(await sb.from("properties").select("id, name, slug, time_zone, check_in_from, check_out_by, turndown_from, webhook_url, currency").eq("id", property).single())!;
  return { ...h, check_in_from: hm(h.check_in_from)!, check_out_by: hm(h.check_out_by)!, turndown_from: hm(h.turndown_from)! } as Hotel;
}

/** The hotel's clock now, as the rules need it. */
export function clockOf(h: Hotel) {
  const { date, time } = hotelNow(h.time_zone);
  return { today: date, time, turndownFrom: h.turndown_from, checkOutBy: h.check_out_by };
}

export async function getReservation(sb: SupabaseClient, id: number): Promise<Reservation> {
  const r = must(await sb.from("reservations").select(COLUMNS).eq("id", id).maybeSingle());
  if (!r) throw new PmsError("That reservation doesn't exist.", 404);
  return toReservation(r as unknown as Raw);
}

/** Stays around today: what the front desk and Hestia care about. */
export async function reservationsAround(sb: SupabaseClient, property: string, today: DateOnly, back = 2, ahead = 30): Promise<Reservation[]> {
  const rows = list(
    await sb
      .from("reservations")
      .select(COLUMNS)
      .eq("property_id", property)
      .gte("departure", addDays(today, -back))
      .lte("arrival", addDays(today, ahead))
      .order("arrival")
      .order("room")
      .order("id")
      .limit(2000),
  );
  return (rows as unknown as Raw[]).map(toReservation);
}

export async function history(sb: SupabaseClient, id: number) {
  return list(await sb.from("history").select("at, who, what").eq("reservation_id", id).order("id", { ascending: false }).limit(50));
}

export async function rooms(sb: SupabaseClient, property: string) {
  const [r, t] = await Promise.all([
    sb.from("rooms").select("number, type_code, floor, housekeeping, out_of_order, ooo_reason, status_at, status_by").eq("property_id", property).order("number"),
    sb.from("room_types").select("code, name, max_guests, base_price, base_min_stay").eq("property_id", property).order("name"),
  ]);
  const types = list(t);
  return {
    types,
    rooms: list(r).map((x) => {
      const type = types.find((y) => y.code === x.type_code);
      return { ...x, type_name: type?.name ?? x.type_code, max_guests: type?.max_guests ?? 2 };
    }),
  };
}

/** The latest delivery of each stay: the front desk's "in Hestia" mark. */
export async function lastDeliveries(sb: SupabaseClient, ids: number[]) {
  const out = new Map<number, { state: string; last_error: string | null; attempts: number; delivered_at: string | null }>();
  for (let i = 0; i < ids.length; i += 200) {
    const rows = list(
      await sb
        .from("deliveries")
        .select("reservation_id, state, last_error, attempts, delivered_at, created_at")
        .in("reservation_id", ids.slice(i, i + 200))
        .order("created_at", { ascending: false }),
    );
    for (const { reservation_id, created_at: _, ...d } of rows) if (!out.has(reservation_id)) out.set(reservation_id, d);
  }
  return out;
}

// ─── What Hestia receives (shown in the stay's drawer; the database builds the real one) ───

export function toHestia(r: Reservation) {
  return {
    external_id: `hpms-${r.id}`,
    reference: r.reference,
    room_number: r.room ?? "",
    arrival: r.arrival,
    departure: r.departure,
    ...(r.eta ? { eta: r.eta } : {}),
    etd: r.etd,
    adults: r.adults,
    kids: r.kids,
    status: r.status,
    front_office_status: r.front_office,
    ...(r.requests ? { special_requests: r.requests } : {}),
    guests: r.guests.map((g) => ({
      external_id: `hpms-g${g.id}`,
      full_name: g.full_name,
      ...(g.email ? { email: g.email } : {}),
      ...(g.phone ? { phone: g.phone } : {}),
    })),
    version: r.version,
    updated_at: r.updated_at,
  };
}
