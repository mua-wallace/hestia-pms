import "server-only";
import { randomBytes } from "node:crypto";
import { announce } from "./bus";
import { db, settings, tx } from "./db";
import { enqueue } from "./outbox";
import { MOVES, frontOfficeStatus, type FrontOfficeStatus, type StayStatus } from "./status";
import { addDays, hotelNow, isDate, isTime, type DateOnly } from "./time";

export class PmsError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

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
  checked_in_at: string | null;
  checked_out_at: string | null;
  updated_at: string;
  version: number;
  guests: Guest[];
};

export type GuestInput = { full_name: string; email?: string | null; phone?: string | null };

/** The hotel's clock now, as the rules need it. */
export function clock() {
  const s = settings();
  const { date, time } = hotelNow(s.time_zone);
  return { today: date, time, turndownFrom: s.turndown_from, checkOutBy: s.check_out_by };
}

// ─── Reading ────────────────────────────────────────────────────────────────

function withGuests(rows: Omit<Reservation, "guests">[]): Reservation[] {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const guests = db()
    .prepare(`SELECT id, reservation_id, full_name, email, phone FROM guests WHERE reservation_id IN (${ids.map(() => "?").join(",")}) ORDER BY position`)
    .all(...ids) as (Guest & { reservation_id: number })[];
  return rows.map((r) => ({ ...r, guests: guests.filter((g) => g.reservation_id === r.id).map(({ reservation_id: _, ...g }) => g) }));
}

const COLUMNS = "id, reference, room, type_code, arrival, departure, eta, etd, adults, kids, status, front_office, requests, channel, checked_in_at, checked_out_at, updated_at, version";

export function getReservation(id: number): Reservation {
  const row = db().prepare(`SELECT ${COLUMNS} FROM reservations WHERE id = ?`).get(id) as Omit<Reservation, "guests"> | undefined;
  if (!row) throw new PmsError("That reservation doesn't exist.", 404);
  return withGuests([row])[0];
}

/** Stays around today: what the front desk and Hestia care about. */
export function reservationsAround(today: DateOnly, back = 2, ahead = 30): Reservation[] {
  const rows = db()
    .prepare(`SELECT ${COLUMNS} FROM reservations WHERE departure >= ? AND arrival <= ? ORDER BY arrival, room, id`)
    .all(addDays(today, -back), addDays(today, ahead)) as Omit<Reservation, "guests">[];
  return withGuests(rows);
}

export function history(id: number) {
  return db().prepare("SELECT at, who, what FROM history WHERE reservation_id = ? ORDER BY id DESC LIMIT 50").all(id) as { at: string; who: string; what: string }[];
}

export function rooms() {
  return db().prepare("SELECT r.number, r.type_code, r.floor, t.name AS type_name, t.max_guests FROM rooms r JOIN room_types t ON t.code = r.type_code ORDER BY r.number").all() as {
    number: string;
    type_code: string;
    floor: string | null;
    type_name: string;
    max_guests: number;
  }[];
}

export function roomTypes() {
  return db().prepare("SELECT code, name, max_guests FROM room_types ORDER BY name").all() as { code: string; name: string; max_guests: number }[];
}

/** Rooms free for every night of [arrival, departure), leaving out one stay (the one being changed). */
export function freeRooms(arrival: DateOnly, departure: DateOnly, except?: number): string[] {
  return (
    db()
      .prepare(
        `SELECT number FROM rooms WHERE number NOT IN (
           SELECT room FROM reservations
            WHERE room IS NOT NULL AND status IN ('confirmed', 'checked_in')
              AND arrival < ? AND departure > ? AND id IS NOT ?)
         ORDER BY number`,
      )
      .all(departure, arrival, except ?? null) as { number: string }[]
  ).map((r) => r.number);
}

// ─── What Hestia receives ───────────────────────────────────────────────────

/** One stay in the shape Hestia's pms_sync takes, plus the front-office status and ETD. */
export function toHestia(r: Reservation) {
  return {
    external_id: `hpms-${r.id}`,
    reference: r.reference,
    room_number: r.room ?? "",
    arrival: r.arrival,
    departure: r.departure,
    ...(r.eta ? { eta: r.eta } : {}),
    // Always sent, null included: Hestia then clears what the desk cleared.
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
export type HestiaItem = ReturnType<typeof toHestia>;

// ─── Writing ────────────────────────────────────────────────────────────────

function note(id: number, who: string, what: string) {
  db().prepare("INSERT INTO history (reservation_id, who, what) VALUES (?, ?, ?)").run(id, who, what);
}

/** After a change: work out the front-office status again, bump the version, queue the webhook. */
function changed(id: number, event: string, reason: string) {
  const c = clock();
  const r = getReservation(id);
  const fo = frontOfficeStatus(r, { today: c.today, time: c.time, turndownFrom: c.turndownFrom });
  db().prepare("UPDATE reservations SET front_office = ?, version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(fo, id);
  if (fo !== r.front_office) note(id, "PMS", `Front office: ${r.front_office ?? "none"} → ${fo ?? "none"}`);
  enqueue(id, event, reason, toHestia(getReservation(id)));
}

const clean = (s: unknown, max: number): string | null => {
  if (typeof s !== "string") return null;
  const v = s.trim().replace(/\s+/g, " ");
  return v ? v.slice(0, max) : null;
};

function checkGuests(input: unknown): GuestInput[] {
  if (!Array.isArray(input) || input.length === 0) throw new PmsError("Add the guest's name.");
  const out = input.slice(0, 6).map((g: Record<string, unknown>) => ({
    full_name: clean(g?.full_name, 120) ?? "",
    email: clean(g?.email, 200)?.toLowerCase() ?? null,
    phone: clean(g?.phone, 40),
  }));
  if (!out[0].full_name) throw new PmsError("Add the guest's name.");
  for (const g of out) if (g.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g.email)) throw new PmsError(`"${g.email}" isn't an email address.`);
  return out.filter((g) => g.full_name);
}

function newReference(): string {
  for (;;) {
    const ref = `HP${randomBytes(4).readUInt32BE() .toString(36).toUpperCase().padStart(6, "0").slice(-6)}`;
    if (!db().prepare("SELECT 1 FROM reservations WHERE reference = ?").get(ref)) return ref;
  }
}

export type BookingInput = {
  arrival: string;
  departure: string;
  type_code?: string;
  room?: string | null;
  adults?: number;
  kids?: number;
  eta?: string | null;
  etd?: string | null;
  requests?: string | null;
  guests: GuestInput[];
  channel?: "website" | "front_desk";
};

/** A new booking: from the guest's booking page or the front desk. */
export function createBooking(input: BookingInput, who: string): Reservation {
  const c = clock();
  if (!isDate(input.arrival) || !isDate(input.departure)) throw new PmsError("Pick the arrival and departure dates.");
  if (input.departure <= input.arrival) throw new PmsError("The departure must be after the arrival.");
  if (input.arrival < c.today) throw new PmsError("The arrival can't be in the past.");
  if (input.arrival > addDays(c.today, 365)) throw new PmsError("Bookings open one year ahead.");
  if (input.departure > addDays(input.arrival, 30)) throw new PmsError("A stay is at most 30 nights here.");
  const eta = input.eta || null;
  const etd = input.etd || null;
  if (eta !== null && !isTime(eta)) throw new PmsError("The arrival time must look like 15:30.");
  if (etd !== null && !isTime(etd)) throw new PmsError("The departure time must look like 10:30.");
  const adults = Math.trunc(Number(input.adults ?? 1));
  const kids = Math.trunc(Number(input.kids ?? 0));
  if (!(adults >= 1 && adults <= 6) || !(kids >= 0 && kids <= 4)) throw new PmsError("1–6 adults and 0–4 children.");
  const guests = checkGuests(input.guests);

  return tx(() => {
    const all = rooms();
    const free = new Set(freeRooms(input.arrival, input.departure));
    let room: (typeof all)[number] | undefined;
    if (input.room) {
      room = all.find((r) => r.number === input.room);
      if (!room) throw new PmsError(`Room ${input.room} doesn't exist.`);
      if (!free.has(room.number)) throw new PmsError(`Room ${room.number} is taken on those nights.`);
    } else {
      const type = input.type_code;
      if (!type || !roomTypes().some((t) => t.code === type)) throw new PmsError("Pick a room type.");
      room = all.find((r) => r.type_code === type && free.has(r.number));
      if (!room) throw new PmsError("That room type is sold out on those nights. Try other dates or another room.");
    }
    if (adults + kids > room.max_guests + 1) throw new PmsError(`A ${room.type_name} sleeps ${room.max_guests} (plus a cot).`);

    const res = db()
      .prepare(
        `INSERT INTO reservations (reference, room, type_code, arrival, departure, eta, etd, adults, kids, requests, channel)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(newReference(), room.number, room.type_code, input.arrival, input.departure, eta, etd, adults, kids, clean(input.requests, 1000), input.channel ?? "front_desk") as { id: number };
    const add = db().prepare("INSERT INTO guests (reservation_id, position, full_name, email, phone) VALUES (?, ?, ?, ?, ?)");
    guests.forEach((g, i) => add.run(res.id, i + 1, g.full_name, g.email ?? null, g.phone ?? null));
    note(res.id, who, `Booked room ${room.number}, ${input.arrival} → ${input.departure}`);
    changed(res.id, "reservation.created", "booked");
    return getReservation(res.id);
  });
}

export type EditInput = Partial<Pick<BookingInput, "arrival" | "departure" | "room" | "eta" | "etd" | "adults" | "kids" | "requests" | "guests">> & { version?: number };

/** The front desk changes a stay: room, dates, times, party, requests, guests. */
export function editReservation(id: number, input: EditInput, who: string): Reservation {
  return tx(() => {
    const r = getReservation(id);
    if (input.version !== undefined && input.version !== r.version) throw new PmsError("Someone else changed this stay. It has been reloaded.", 409);
    if (r.status !== "confirmed" && r.status !== "checked_in") throw new PmsError("A closed stay can't be changed.");
    const c = clock();
    const arrival = input.arrival ?? r.arrival;
    const departure = input.departure ?? r.departure;
    if (!isDate(arrival) || !isDate(departure) || departure <= arrival) throw new PmsError("The departure must be after the arrival.");
    if (r.status === "checked_in" && arrival !== r.arrival) throw new PmsError("The guest is in: only the departure can move.");
    if (r.status === "confirmed" && arrival !== r.arrival && arrival < c.today) throw new PmsError("The arrival can't move into the past.");
    if (departure < c.today) throw new PmsError("The departure can't be in the past.");
    const room = input.room === undefined ? r.room : input.room || null;
    if (!room) throw new PmsError("A stay needs a room.");
    const target = rooms().find((x) => x.number === room);
    if (!target) throw new PmsError(`Room ${room} doesn't exist.`);
    if (!freeRooms(arrival, departure, id).includes(room)) throw new PmsError(`Room ${room} is taken on those nights.`);
    const eta = input.eta === undefined ? r.eta : input.eta || null;
    const etd = input.etd === undefined ? r.etd : input.etd || null;
    if (eta !== null && !isTime(eta)) throw new PmsError("The arrival time must look like 15:30.");
    if (etd !== null && !isTime(etd)) throw new PmsError("The departure time must look like 10:30.");
    const adults = Math.trunc(Number(input.adults ?? r.adults));
    const kids = Math.trunc(Number(input.kids ?? r.kids));
    if (!(adults >= 1 && adults <= 6) || !(kids >= 0 && kids <= 4)) throw new PmsError("1–6 adults and 0–4 children.");
    const requests = input.requests === undefined ? r.requests : clean(input.requests, 1000);

    const what: string[] = [];
    if (room !== r.room) what.push(`room ${r.room ?? "none"} → ${room}`);
    if (arrival !== r.arrival || departure !== r.departure) what.push(`dates ${r.arrival} → ${r.departure} became ${arrival} → ${departure}`);
    if (eta !== r.eta) what.push(`ETA ${r.eta ?? "none"} → ${eta ?? "none"}`);
    if (etd !== r.etd) what.push(`ETD ${r.etd ?? "none"} → ${etd ?? "none"}`);
    if (adults !== r.adults || kids !== r.kids) what.push(`party ${r.adults}+${r.kids} → ${adults}+${kids}`);
    if (requests !== r.requests) what.push("requests");

    db()
      .prepare("UPDATE reservations SET room = ?, type_code = ?, arrival = ?, departure = ?, eta = ?, etd = ?, adults = ?, kids = ?, requests = ? WHERE id = ?")
      .run(room, target.type_code, arrival, departure, eta, etd, adults, kids, requests, id);

    if (input.guests) {
      const guests = checkGuests(input.guests);
      const old = r.guests;
      // Keep each guest's id where the position is kept, so Hestia keeps the same guest.
      guests.forEach((g, i) => {
        if (old[i]) db().prepare("UPDATE guests SET full_name = ?, email = ?, phone = ? WHERE id = ?").run(g.full_name, g.email ?? null, g.phone ?? null, old[i].id);
        else db().prepare("INSERT INTO guests (reservation_id, position, full_name, email, phone) VALUES (?, ?, ?, ?, ?)").run(id, i + 1, g.full_name, g.email ?? null, g.phone ?? null);
      });
      for (const g of old.slice(guests.length)) db().prepare("DELETE FROM guests WHERE id = ?").run(g.id);
      const before = old.map((g) => `${g.full_name}|${g.email ?? ""}|${g.phone ?? ""}`).join(";");
      const after = guests.map((g) => `${g.full_name}|${g.email ?? ""}|${g.phone ?? ""}`).join(";");
      if (before !== after) what.push("guests");
    }
    if (what.length === 0) return r;
    note(id, who, `Changed ${what.join(", ")}`);
    changed(id, "reservation.updated", what.join(", "));
    return getReservation(id);
  });
}

const VERB: Record<StayStatus, string> = {
  confirmed: "Confirmed",
  checked_in: "Checked in",
  checked_out: "Checked out",
  cancelled: "Cancelled",
  no_show: "Marked no-show",
};

/** Check in, check out, cancel, no-show. */
export function moveReservation(id: number, to: StayStatus, who: string): Reservation {
  return tx(() => {
    const r = getReservation(id);
    if (!MOVES[r.status].includes(to)) throw new PmsError(`A stay that is ${r.status.replace("_", " ")} can't be ${VERB[to].toLowerCase()}.`, 409);
    const c = clock();
    let departure = r.departure;
    if (to === "checked_in") {
      if (r.arrival > c.today) throw new PmsError(`The guest arrives on ${r.arrival}: check in from that day.`);
      if (r.departure <= c.today) throw new PmsError("This stay has already ended. Change the departure first.");
      if (!r.room) throw new PmsError("Give the stay a room before checking in.");
      const busy = db().prepare("SELECT reference FROM reservations WHERE room = ? AND status = 'checked_in' AND id <> ?").get(r.room, id) as { reference: string } | undefined;
      if (busy) throw new PmsError(`Room ${r.room} still has a guest in (${busy.reference}). Check them out first.`, 409);
    }
    if (to === "no_show" && r.arrival > c.today) throw new PmsError("A guest can only be a no-show on or after their arrival day.");
    if (to === "checked_out" && r.departure > c.today) {
      // Leaving early: the stay ends today (a same-day stay keeps its one night).
      departure = c.today > r.arrival ? c.today : addDays(r.arrival, 1);
    }
    db()
      .prepare(
        `UPDATE reservations SET status = ?, departure = ?,
           checked_in_at = CASE WHEN ? = 'checked_in' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE checked_in_at END,
           checked_out_at = CASE WHEN ? = 'checked_out' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE checked_out_at END
         WHERE id = ?`,
      )
      .run(to, departure, to, to, id);
    note(id, who, departure !== r.departure ? `${VERB[to]} early (departure ${r.departure} → ${departure})` : VERB[to]);
    changed(id, `reservation.${to}`, VERB[to].toLowerCase());
    return getReservation(id);
  });
}

/** Queue the stay again as it is now (the front desk's "Send to Hestia again"). */
export function resend(id: number, who: string) {
  tx(() => {
    const r = getReservation(id);
    note(id, who, "Sent to Hestia again");
    enqueue(id, "reservation.updated", "sent again", toHestia(r));
  });
}

/**
 * The clock: as time passes a stay moves from Arrival to Stayover, Turndown
 * and Departure without anyone touching it. Each move is sent to Hestia.
 */
export function tick(): number {
  const c = clock();
  const rows = db()
    .prepare("SELECT id, arrival, departure, status, front_office FROM reservations WHERE departure >= ? AND arrival <= ? AND status NOT IN ('cancelled', 'no_show')")
    .all(addDays(c.today, -3), addDays(c.today, 1)) as { id: number; arrival: string; departure: string; status: StayStatus; front_office: string | null }[];
  let moved = 0;
  for (const r of rows) {
    const fo = frontOfficeStatus(r, { today: c.today, time: c.time, turndownFrom: c.turndownFrom });
    if (fo === r.front_office) continue;
    tx(() => changed(r.id, "reservation.front_office", `${r.front_office ?? "none"} → ${fo ?? "none"}`));
    announce("reservation", r.id);
    moved++;
  }
  return moved;
}
