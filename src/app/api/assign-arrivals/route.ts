import { handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Today's arrivals not yet in: each into the best free room (Inspected first). Returns the moves. */
export async function POST() {
  return handle(
    async () => {
      const { sb, property } = await staffApi();
      return { moves: must(await sb.rpc("pms_assign_arrivals", { p_property: property })) };
    },
    { changes: true },
  );
}
