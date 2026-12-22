import { body, handle, must } from "@/lib/http";
import { getReservation, history, toHestia } from "@/lib/reservations";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return handle(async () => {
    const { sb } = await staffApi();
    const [r, log, previous] = await Promise.all([getReservation(sb, id), history(sb, id), sb.rpc("pms_guest_history", { p_id: id })]);
    return { reservation: r, history: log, hestia: toHestia(r), previous: must(previous) };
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
