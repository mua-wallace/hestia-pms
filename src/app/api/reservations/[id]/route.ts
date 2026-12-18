import { body, handle, who } from "@/lib/http";
import { editReservation, getReservation, history, toHestia, type EditInput } from "@/lib/reservations";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return handle(() => {
    const r = getReservation(id);
    return { reservation: r, history: history(id), hestia: toHestia(r) };
  });
}

export async function PATCH(request: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return handle(async () => editReservation(id, (await body(request)) as EditInput, who(request)), { announce: true });
}
