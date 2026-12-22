import { body, handle, must } from "@/lib/http";
import { getReservation } from "@/lib/reservations";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** {"to": "checked_in" | "checked_out" | "cancelled" | "no_show"} */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return handle(
    async () => {
      const { sb } = await staffApi();
      const { to } = await body(request);
      must(await sb.rpc("pms_move", { p_id: id, p_to: String(to ?? "") }));
      return getReservation(sb, id);
    },
    { changes: true },
  );
}
