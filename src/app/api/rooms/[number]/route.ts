import { body, handle, must } from "@/lib/http";
import { rooms } from "@/lib/reservations";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** A room's housekeeping status and out of order: {"housekeeping"?, "out_of_order"?, "reason"?}. Any staff member. */
export async function PATCH(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  return handle(async () => {
    const { sb, property } = await staffApi();
    must(await sb.rpc("pms_set_room_status", { p_property: property, p_room: decodeURIComponent(number), p: await body(request) }));
    return rooms(sb, property);
  });
}
