import "server-only";
import { ariValues, flatRevision, type Night } from "./channexAri";
import { serviceSupabase } from "./supabase";

/*
 * Channex (step 7): the channel manager that sells the hotels on Booking.com,
 * Expedia and Airbnb. One Channex account for this PMS (CHANNEX_API_KEY);
 * each hotel is a Channex property, each room type a Channex room type with
 * one rate plan ("Standard", per room).
 *
 * The heartbeat calls channexBeat(): ARI changes go out (at most once per
 * beat per hotel, under Channex's 10 calls a minute), then the booking feed
 * comes in. Without CHANNEX_API_KEY nothing runs.
 */

const TIMEOUT_MS = 20_000;

export type ChannexConfig = { base: string; key: string; staging: boolean };

export function channexConfig(): ChannexConfig | null {
  const key = process.env.CHANNEX_API_KEY?.trim();
  if (!key) return null;
  const base = (process.env.CHANNEX_API_URL?.trim() || "https://staging.channex.io/api/v1").replace(/\/+$/, "");
  return { base, key, staging: base.includes("staging") };
}

/** Where people manage the hotel in Channex (its own pages, not the API). */
export const channexApp = (cfg: ChannexConfig) => cfg.base.replace(/\/api\/v1$/, "");

export class ChannexError extends Error {
  readonly status: number;
  readonly retryAfterS: number | null;
  constructor(message: string, status: number, retryAfterS: number | null = null) {
    super(message);
    this.name = "ChannexError";
    this.status = status;
    this.retryAfterS = retryAfterS;
  }
}

export async function channex<T = Record<string, unknown>>(cfg: ChannexConfig, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.base}${path}`, {
      method,
      headers: { "user-api-key": cfg.key, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
  } catch (e) {
    throw new ChannexError(`Channex didn't answer: ${e instanceof Error ? e.message : String(e)}`, 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const retry = Number(res.headers.get("retry-after"));
    throw new ChannexError(`Channex answered ${res.status}: ${describeErrors(data) || text.slice(0, 200) || res.statusText}`, res.status, Number.isFinite(retry) && retry > 0 ? retry : null);
  }
  return data as T;
}

/** Channex's error body ({"errors": {"code", "title", "details": {...}}}) in one line. */
function describeErrors(data: unknown): string {
  const e = (data as { errors?: { title?: string; details?: Record<string, unknown> } } | null)?.errors;
  if (!e) return "";
  const details = e.details ? Object.entries(e.details).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(", ") : String(v)}`).join("; ") : "";
  return [e.title, details].filter(Boolean).join(": ");
}

const idOf = (r: { data?: { id?: string } }, what: string) => {
  const id = r.data?.id;
  if (!id) throw new ChannexError(`Channex didn't return the new ${what}'s id.`, 502);
  return id;
};

// ---------------------------------------------------------------------------
// Setting a hotel up

type SetupType = { code: string; name: string; max_guests: number; base_price: string | number | null; rooms: number; room_type_id: string | null; rate_plan_id: string | null };
type Setup = { name: string; currency: string; time_zone: string; channex_property_id: string | null; types: SetupType[] };

export type ConnectResult = { property_id: string; created: string[]; updated: string[]; skipped: string[] };

/**
 * Creates what is missing in Channex (the property, a room type and a rate
 * plan per room type with rooms) and updates room counts; returns the ids
 * for pms_channex_link. Ids created before a failure are still returned in
 * the error's `partial`, so nothing is created twice.
 */
export async function connectHotel(cfg: ChannexConfig, setup: Setup): Promise<{ link: Record<string, unknown>; result: ConnectResult; error?: Error }> {
  const result: ConnectResult = { property_id: setup.channex_property_id ?? "", created: [], updated: [], skipped: [] };
  const types: { code: string; room_type_id: string; rate_plan_id: string | null }[] = [];
  const link = () => ({ property_id: result.property_id, types });
  try {
    if (!result.property_id) {
      const r = await channex<{ data?: { id?: string } }>(cfg, "POST", "/properties", {
        property: { title: setup.name, currency: setup.currency, timezone: setup.time_zone, property_type: "hotel" },
      });
      result.property_id = idOf(r, "property");
      result.created.push(`property "${setup.name}"`);
    }
    for (const t of setup.types) {
      if (t.rooms < 1) {
        if (!t.room_type_id) result.skipped.push(`${t.code} (no rooms)`);
        continue;
      }
      let roomType = t.room_type_id;
      if (roomType) {
        await channex(cfg, "PUT", `/room_types/${roomType}`, { room_type: { title: t.name, count_of_rooms: t.rooms, occ_adults: t.max_guests } });
        result.updated.push(`${t.code} (${t.rooms} room${t.rooms === 1 ? "" : "s"})`);
      } else {
        const r = await channex<{ data?: { id?: string } }>(cfg, "POST", "/room_types", {
          room_type: { property_id: result.property_id, title: t.name, count_of_rooms: t.rooms, occ_adults: t.max_guests, occ_children: 0, occ_infants: 0 },
        });
        roomType = idOf(r, "room type");
        result.created.push(`room type ${t.code}`);
      }
      types.push({ code: t.code, room_type_id: roomType, rate_plan_id: t.rate_plan_id });
      if (!t.rate_plan_id) {
        const price = Number(t.base_price);
        const r = await channex<{ data?: { id?: string } }>(cfg, "POST", "/rate_plans", {
          rate_plan: {
            title: `${t.name} – Standard`,
            property_id: result.property_id,
            room_type_id: roomType,
            sell_mode: "per_room",
            rate_mode: "manual",
            options: [{ occupancy: t.max_guests, is_primary: true, rate: price > 0 ? price.toFixed(2) : "100.00" }],
          },
        });
        types[types.length - 1].rate_plan_id = idOf(r, "rate plan");
        result.created.push(`rate plan ${t.code}`);
      }
    }
    return { link: link(), result };
  } catch (e) {
    return { link: link(), result, error: e instanceof Error ? e : new Error(String(e)) };
  }
}

// ---------------------------------------------------------------------------
// The heartbeat's work

type Claimed = { property_id: string; channex_property_id: string; max_id: number; types: { type_code: string; room_type_id: string; rate_plan_id: string | null; date_from: string; date_to: string }[] };

// The heartbeat beats every 20 s: at most 3 sends a minute per hotel (Channex
// allows 10 for availability and 10 for restrictions) and 3 feed reads.
const g = globalThis as unknown as { __channexBusy?: boolean };

export async function channexBeat(): Promise<void> {
  const cfg = channexConfig();
  if (!cfg || g.__channexBusy) return;
  g.__channexBusy = true;
  try {
    await pushAri(cfg);
    await pullBookings(cfg);
  } finally {
    g.__channexBusy = false;
  }
}

/** Every hotel with changed nights: availability, then prices and restrictions. */
async function pushAri(cfg: ChannexConfig) {
  const sb = serviceSupabase();
  const { data, error } = await sb.rpc("pms_channex_claim");
  if (error) throw error;
  for (const h of (data ?? []) as Claimed[]) {
    try {
      const availability = [];
      const restrictions = [];
      for (const t of h.types) {
        if (!t.rate_plan_id) continue;
        const nights = await sb.rpc("pms_channex_ari", { p_property: h.property_id, p_type: t.type_code, p_from: t.date_from, p_to: t.date_to });
        if (nights.error) throw nights.error;
        const v = ariValues({ property: h.channex_property_id, roomType: t.room_type_id, ratePlan: t.rate_plan_id }, (nights.data ?? []) as Night[]);
        availability.push(...v.availability);
        restrictions.push(...v.restrictions);
      }
      if (availability.length) await channex(cfg, "POST", "/availability", { values: availability });
      if (restrictions.length) await channex(cfg, "POST", "/restrictions", { values: restrictions });
      const done = await sb.rpc("pms_channex_pushed", { p_property: h.property_id, p_max_id: h.max_id });
      if (done.error) throw done.error;
    } catch (e) {
      const wait = e instanceof ChannexError ? (e.retryAfterS ?? (e.status === 429 ? 60 : e.status >= 500 || e.status === 0 ? 60 : 300)) : 60;
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[pms] channex ari", msg);
      await sb.rpc("pms_channex_push_failed", { p_property: h.property_id, p_error: msg, p_wait_s: wait });
    }
  }
}

/** New, changed and cancelled bookings: applied once, then acknowledged. */
async function pullBookings(cfg: ChannexConfig) {
  const sb = serviceSupabase();
  const feed = await channex<{ data?: Record<string, unknown>[] }>(cfg, "GET", "/booking_revisions/feed?order%5Binserted_at%5D=asc&pagination%5Blimit%5D=100");
  for (const item of feed.data ?? []) {
    const rev = flatRevision(item);
    const id = String(rev.id ?? "");
    if (!id) continue;
    const { data, error } = await sb.rpc("pms_channex_revision", { p: rev });
    if (error) {
      console.error("[pms] channex revision", id, error.message);
      continue;
    }
    const outcome = String(data);
    if (outcome === "applied" || outcome === "duplicate") {
      try {
        await channex(cfg, "POST", `/booking_revisions/${encodeURIComponent(id)}/ack`);
        await sb.rpc("pms_channex_acked", { p_id: id });
      } catch (e) {
        console.error("[pms] channex ack", id, e instanceof Error ? e.message : e);
      }
    } else if (outcome.startsWith("failed")) {
      console.error("[pms] channex revision", id, outcome);
    }
  }
}
