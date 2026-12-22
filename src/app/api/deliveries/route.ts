import { handle, list } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The latest 200 webhooks of the hotel being worked on. */
export async function GET() {
  return handle(async () => {
    const { sb, property } = await staffApi();
    const rows = list(
      await sb
        .from("deliveries")
        .select("id, reservation_id, event, reason, state, attempts, next_at, last_status, last_error, last_response, created_at, delivered_at, reservations(reference)")
        .eq("property_id", property)
        .order("created_at", { ascending: false })
        .limit(200),
    );
    return rows.map(({ reservations, ...d }) => ({ ...d, reference: (reservations as unknown as { reference: string } | null)?.reference ?? "" }));
  });
}
