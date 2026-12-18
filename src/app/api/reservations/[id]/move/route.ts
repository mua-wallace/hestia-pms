import { body, handle, who } from "@/lib/http";
import { moveReservation, PmsError } from "@/lib/reservations";
import { STAY_STATUSES, type StayStatus } from "@/lib/status";

export const dynamic = "force-dynamic";

/** {"to": "checked_in" | "checked_out" | "cancelled" | "no_show"} */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return handle(async () => {
    const { to } = await body(request);
    if (!STAY_STATUSES.includes(to as StayStatus)) throw new PmsError("Unknown status.");
    return moveReservation(id, to as StayStatus, who(request));
  }, { announce: true });
}
