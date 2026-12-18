import { db, tx } from "@/lib/db";
import { body, handle } from "@/lib/http";
import { PmsError, roomTypes, rooms } from "@/lib/reservations";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(() => ({ rooms: rooms(), types: roomTypes() }));
}

/**
 * Replace the room list: {"rooms": [{"number": "101", "type_code": "KING", "floor": "1"}]}.
 * Rooms must match the Hestia hotel's room numbers. A room with stays can't be removed.
 */
export async function PUT(request: Request) {
  return handle(async () => {
    const b = await body(request);
    if (!Array.isArray(b.rooms) || b.rooms.length === 0 || b.rooms.length > 500) throw new PmsError("Give 1 to 500 rooms.");
    const types = new Set(roomTypes().map((t) => t.code));
    const list = (b.rooms as Record<string, unknown>[]).map((r) => ({
      number: String(r.number ?? "").trim().toUpperCase(),
      type_code: String(r.type_code ?? "").trim().toUpperCase(),
      floor: String(r.floor ?? "").trim() || null,
    }));
    const seen = new Set<string>();
    for (const r of list) {
      if (!/^[A-Z0-9-]{1,10}$/.test(r.number)) throw new PmsError(`"${r.number}" isn't a room number.`);
      if (seen.has(r.number)) throw new PmsError(`Room ${r.number} is listed twice.`);
      seen.add(r.number);
      if (!types.has(r.type_code)) throw new PmsError(`Room ${r.number}: "${r.type_code}" isn't a room type (${[...types].join(", ")}).`);
    }
    tx(() => {
      for (const old of rooms()) {
        if (seen.has(old.number)) continue;
        const used = db().prepare("SELECT 1 FROM reservations WHERE room = ? LIMIT 1").get(old.number);
        if (used) throw new PmsError(`Room ${old.number} has stays, so it can't be removed.`);
        db().prepare("DELETE FROM rooms WHERE number = ?").run(old.number);
      }
      const up = db().prepare("INSERT INTO rooms (number, type_code, floor) VALUES (?, ?, ?) ON CONFLICT(number) DO UPDATE SET type_code = excluded.type_code, floor = excluded.floor");
      for (const r of list) up.run(r.number, r.type_code, r.floor);
    });
    return { rooms: rooms() };
  }, { announce: true });
}
