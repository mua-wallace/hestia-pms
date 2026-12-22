import { handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Move a stay that hasn't arrived to a better room, if there is one. */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return handle(
    async () => {
      const { sb } = await staffApi();
      return must(await sb.rpc("pms_best_room", { p_id: id }));
    },
    { changes: true },
  );
}
