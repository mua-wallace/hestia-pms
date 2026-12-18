import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { settings } from "@/lib/db";
import { clock, reservationsAround, toHestia } from "@/lib/reservations";
import { addDays, isDate } from "@/lib/time";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/**
 * The PMS's read API, for Hestia's "Sync now" and its 15-minute sync:
 * every stay from yesterday's departures to three weeks ahead, in Hestia's shape.
 *   GET /api/v1/reservations[?from=YYYY-MM-DD&to=YYYY-MM-DD]
 *   Authorization: Bearer <api key>
 */
export async function GET(request: Request) {
  const s = settings();
  const header = request.headers.get("authorization") ?? "";
  const sent = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!sent || !same(sent, s.api_key)) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });

  const c = clock();
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if ((from && !isDate(from)) || (to && !isDate(to))) return NextResponse.json({ error: "Dates look like 2026-12-18." }, { status: 400 });
  const items = reservationsAround(c.today, 1, 21)
    .filter((r) => (!from || r.departure >= from) && (!to || r.arrival <= to) && r.departure >= addDays(c.today, -1))
    .map(toHestia);
  return NextResponse.json({ property: { name: s.hotel_name, time_zone: s.time_zone }, today: c.today, time: c.time, reservations: items });
}
