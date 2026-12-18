import { settings } from "@/lib/db";
import { handle } from "@/lib/http";
import { clock, freeRooms, PmsError, roomTypes, rooms } from "@/lib/reservations";
import { isDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/** How many rooms of each type are free for the nights asked. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  return handle(() => {
    const arrival = url.searchParams.get("arrival");
    const departure = url.searchParams.get("departure");
    const c = clock();
    const base = { hotel: settings().hotel_name, today: c.today, check_in_from: settings().check_in_from, check_out_by: settings().check_out_by };
    if (!arrival || !departure) return { ...base, types: roomTypes().map((t) => ({ ...t, free: null })) };
    if (!isDate(arrival) || !isDate(departure) || departure <= arrival) throw new PmsError("Pick an arrival and a later departure.");
    const free = new Set(freeRooms(arrival, departure));
    const all = rooms();
    return { ...base, types: roomTypes().map((t) => ({ ...t, free: all.filter((r) => r.type_code === t.code && free.has(r.number)).length })) };
  });
}
