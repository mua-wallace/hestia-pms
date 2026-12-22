import { handle } from "@/lib/http";
import { clockOf, hotel, lastDeliveries, reservationsAround, rooms } from "@/lib/reservations";
import { staffApi } from "@/lib/session";
import { deskList } from "@/lib/status";

export const dynamic = "force-dynamic";

/** Everything the front desk shows, for the hotel being worked on. */
export async function GET() {
  return handle(async () => {
    const { sb, property } = await staffApi();
    const h = await hotel(sb, property);
    const c = clockOf(h);
    const [list, rr] = await Promise.all([reservationsAround(sb, property, c.today), rooms(sb, property)]);
    const sent = await lastDeliveries(sb, list.map((r) => r.id));
    return {
      clock: c,
      hotel: { id: h.id, name: h.name, slug: h.slug, time_zone: h.time_zone, currency: h.currency, connected: Boolean(h.webhook_url) },
      rooms: rr.rooms,
      types: rr.types,
      reservations: list.map((r) => ({ ...r, list: deskList(r, c.today), delivery: sent.get(r.id) ?? null })),
    };
  });
}
