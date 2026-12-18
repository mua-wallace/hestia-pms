import { settings } from "@/lib/db";
import { handle } from "@/lib/http";
import { lastDeliveries } from "@/lib/outbox";
import { clock, reservationsAround, roomTypes, rooms } from "@/lib/reservations";
import { deskList } from "@/lib/status";

export const dynamic = "force-dynamic";

/** Everything the front desk shows. */
export async function GET() {
  return handle(() => {
    const c = clock();
    const s = settings();
    const sent = lastDeliveries();
    return {
      clock: c,
      hotel: { name: s.hotel_name, time_zone: s.time_zone, connected: Boolean(s.webhook_url) },
      rooms: rooms(),
      types: roomTypes(),
      reservations: reservationsAround(c.today).map((r) => ({ ...r, list: deskList(r, c.today), delivery: sent.get(r.id) ?? null })),
    };
  });
}
