import { body, handle, must } from "@/lib/http";
import { rooms } from "@/lib/reservations";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const { sb, property } = await staffApi();
    return rooms(sb, property);
  });
}

/**
 * Replace the room types and/or the room list:
 * {"types": [{"code": "DBL", "name": "Double Room", "max_guests": 2}], "rooms": [{"number": "101", "type_code": "DBL", "floor": "1"}]}.
 * Room numbers must be the Hestia hotel's. A type or room with stays can't be removed.
 */
export async function PUT(request: Request) {
  return handle(async () => {
    const { sb, property } = await staffApi(["owner", "manager"]);
    const b = await body(request);
    if (b.types !== undefined) must(await sb.rpc("pms_set_room_types", { p_property: property, p: b.types }));
    if (b.rooms !== undefined) must(await sb.rpc("pms_set_rooms", { p_property: property, p: b.rooms }));
    return rooms(sb, property);
  });
}
