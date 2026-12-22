import { body, handle, must } from "@/lib/http";
import { getReservation, history, toHestia } from "@/lib/reservations";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return handle(async () => {
    const { sb } = await staffApi();
    const r = await getReservation(sb, id);
    return { reservation: r, history: await history(sb, id), hestia: toHestia(r) };
  });
}

export async function PATCH(request: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return handle(
    async () => {
      const { sb } = await staffApi();
      must(await sb.rpc("pms_edit", { p_id: id, p: await body(request) }));
      return getReservation(sb, id);
    },
    { changes: true },
  );
}
