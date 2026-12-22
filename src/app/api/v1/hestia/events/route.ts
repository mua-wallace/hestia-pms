import { NextResponse } from "next/server";
import { fromDb } from "@/lib/errors";
import { verifySignature } from "@/lib/link";
import { serviceSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const MAX_BYTES = 512 * 1024;

/**
 * What Hestia tells the PMS, signed with the hotel's signing secret:
 *   POST /api/v1/hestia/events
 *   Authorization: Bearer <api key>
 *   Hestia-PMS-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "t.body")>
 *   {"id", "type": "room.status", "data": {"number", "housekeeping", "out_of_order", "reason", "at"}}
 *   {"id", "type": "rooms.snapshot", "data": {"rooms": [...], "at"}}
 * Answers 200 when applied or ignored (an unknown room, an older change),
 * 401 bad key or signature, 400 a body the PMS can't read. Hestia retries
 * anything else.
 */
export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const key = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!key) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: "Too large." }, { status: 413 });

  const sb = serviceSupabase();
  const found = await sb.rpc("pms_hestia_key", { p_key: key });
  if (found.error) return failed(found.error);
  const link = found.data as { property: string; secret: string } | null;
  if (!link) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });
  const check = verifySignature(request.headers.get("hestia-pms-signature"), raw, link.secret);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: 401 });

  let event: { id?: unknown; type?: unknown; data?: unknown };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Not JSON." }, { status: 400 });
  }
  if (!event || typeof event !== "object" || typeof event.data !== "object" || event.data === null) {
    return NextResponse.json({ error: "Expected {id, type, data}." }, { status: 400 });
  }
  if (event.type === "room.status") {
    const r = await sb.rpc("pms_hestia_room_status", { p_property: link.property, p: event.data });
    return r.error ? failed(r.error) : NextResponse.json({ ok: true, result: r.data });
  }
  if (event.type === "rooms.snapshot") {
    const r = await sb.rpc("pms_hestia_rooms", { p_property: link.property, p: event.data });
    return r.error ? failed(r.error) : NextResponse.json({ ok: true, rooms: r.data });
  }
  return NextResponse.json({ ok: true, ignored: String(event.type) });
}

function failed(error: { code?: string; message: string }) {
  const e = fromDb(error);
  if (e.status === 500) console.error("[pms] hestia event", error.message);
  return NextResponse.json({ error: e.message }, { status: e.status });
}
