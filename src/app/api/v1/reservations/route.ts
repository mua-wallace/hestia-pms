import { NextResponse } from "next/server";
import { serviceSupabase } from "@/lib/supabase";
import { isDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/**
 * Hestia's read API, for its "Sync now" and its 15-minute sync: every stay
 * from yesterday's departures to three weeks ahead, in Hestia's shape. The
 * API key says which hotel.
 *   GET /api/v1/reservations[?from=YYYY-MM-DD&to=YYYY-MM-DD]
 *   Authorization: Bearer <api key>
 */
export async function GET(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const key = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!key) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if ((from && !isDate(from)) || (to && !isDate(to))) return NextResponse.json({ error: "Dates look like 2026-12-18." }, { status: 400 });
  const { data, error } = await serviceSupabase().rpc("pms_api_reservations", { p_key: key, p_from: from, p_to: to });
  if (error) {
    console.error("[pms] read api", error.message);
    return NextResponse.json({ error: "Something went wrong in the PMS." }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });
  return NextResponse.json(data);
}
