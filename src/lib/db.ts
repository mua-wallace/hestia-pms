import "server-only";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/*
 * The PMS's own data, in one SQLite file (data/pms.sqlite, or PMS_DB_FILE).
 * Nothing here is shared with Hestia: Hestia only hears about it by webhook
 * or by reading /api/v1/reservations.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS room_types (code TEXT PRIMARY KEY, name TEXT NOT NULL, max_guests INTEGER NOT NULL DEFAULT 2);
CREATE TABLE IF NOT EXISTS rooms (
  number TEXT PRIMARY KEY,
  type_code TEXT NOT NULL REFERENCES room_types(code),
  floor TEXT
);
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  room TEXT REFERENCES rooms(number),
  type_code TEXT NOT NULL REFERENCES room_types(code),
  arrival TEXT NOT NULL,
  departure TEXT NOT NULL,
  eta TEXT,
  etd TEXT,
  adults INTEGER NOT NULL DEFAULT 1,
  kids INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'confirmed',
  front_office TEXT,
  requests TEXT,
  channel TEXT NOT NULL DEFAULT 'front_desk',
  checked_in_at TEXT,
  checked_out_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  version INTEGER NOT NULL DEFAULT 1,
  CHECK (departure > arrival)
);
CREATE INDEX IF NOT EXISTS reservations_dates ON reservations(arrival, departure);
CREATE TABLE IF NOT EXISTS guests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT
);
CREATE INDEX IF NOT EXISTS guests_reservation ON guests(reservation_id, position);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  who TEXT NOT NULL,
  what TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  reason TEXT NOT NULL,
  payload TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_status INTEGER,
  last_error TEXT,
  last_response TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries(state, next_at);
CREATE INDEX IF NOT EXISTS deliveries_reservation ON deliveries(reservation_id, created_at);
`;

export type Settings = {
  hotel_name: string;
  time_zone: string;
  check_in_from: string;
  check_out_by: string;
  turndown_from: string;
  webhook_url: string;
  webhook_secret: string;
  api_key: string;
};

const DEFAULT_TYPES = [
  ["KING", "King Room", 2],
  ["TWIN", "Twin Room", 2],
  ["JS", "Junior Suite", 3],
  ["PS", "Presidential Suite", 4],
] as const;

function seed(db: DatabaseSync) {
  const has = db.prepare("SELECT count(*) AS n FROM settings").get() as { n: number };
  if (has.n > 0) return;
  const defaults: Settings = {
    hotel_name: "Hestia Test Hotel",
    time_zone: process.env.PMS_TIME_ZONE ?? "Europe/Zurich",
    check_in_from: "15:00",
    check_out_by: "11:00",
    turndown_from: "18:00",
    webhook_url: "",
    webhook_secret: `whsec_${randomBytes(24).toString("base64url")}`,
    api_key: `pms_${randomBytes(24).toString("base64url")}`,
  };
  const set = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  for (const [k, v] of Object.entries(defaults)) set.run(k, v);
  const type = db.prepare("INSERT INTO room_types (code, name, max_guests) VALUES (?, ?, ?)");
  for (const t of DEFAULT_TYPES) type.run(...t);
  // Three floors of eight; matched to the Hestia hotel's room numbers on the Rooms page.
  const room = db.prepare("INSERT INTO rooms (number, type_code, floor) VALUES (?, ?, ?)");
  for (const floor of [1, 2, 3]) {
    for (let n = 1; n <= 8; n++) {
      const type = n <= 4 ? "KING" : n <= 6 ? "TWIN" : n === 7 ? "JS" : "PS";
      room.run(`${floor}${String(n).padStart(2, "0")}`, type, String(floor));
    }
  }
}

function open(): DatabaseSync {
  const file = process.env.PMS_DB_FILE ?? path.join(process.cwd(), "data", "pms.sqlite");
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  seed(db);
  return db;
}

const g = globalThis as unknown as { __pmsDb?: DatabaseSync };
export const db = (): DatabaseSync => (g.__pmsDb ??= open());

export function settings(): Settings {
  const rows = db().prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Settings;
}

export function saveSettings(patch: Partial<Settings>) {
  const set = db().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) set.run(k, v);
}

/** Runs fn in one transaction. */
export function tx<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    d.exec("COMMIT");
    return out;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}
