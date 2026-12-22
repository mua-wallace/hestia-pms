import { body, handle, must } from "@/lib/http";
import { getReservation } from "@/lib/reservations";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The front desk takes a booking (walk-in, phone). */
export async function POST(request: Request) {
  return handle(
    async () => {
      const { sb, property } = await staffApi();
      const id = must(await sb.rpc("pms_book", { p_property: property, p: await body(request) })) as number;
      return getReservation(sb, id);
    },
    { changes: true },
  );
}
