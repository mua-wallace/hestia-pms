import { announce } from "@/lib/bus";
import { handle } from "@/lib/http";
import { payloadOf, retryNow } from "@/lib/outbox";
import { PmsError } from "@/lib/reservations";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** The exact body that was (or will be) posted. */
export async function GET(_: Request, { params }: Ctx) {
  const { id } = await params;
  return handle(() => {
    const p = payloadOf(id);
    if (!p) throw new PmsError("No such delivery.", 404);
    return JSON.parse(p);
  });
}

/** Try a failed delivery again now. */
export async function POST(_: Request, { params }: Ctx) {
  const { id } = await params;
  return handle(() => {
    retryNow(id);
    announce("delivery", id);
  });
}
