import { PmsError } from "@/lib/errors";
import { handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** The exact body that was (or will be) posted. */
export async function GET(_: Request, { params }: Ctx) {
  const { id } = await params;
  return handle(async () => {
    const { sb } = await staffApi();
    const d = must(await sb.from("deliveries").select("payload").eq("id", id).maybeSingle());
    if (!d) throw new PmsError("No such delivery.", 404);
    return JSON.parse(d.payload);
  });
}

/** Try a failed delivery again now. */
export async function POST(_: Request, { params }: Ctx) {
  const { id } = await params;
  return handle(
    async () => {
      const { sb } = await staffApi();
      must(await sb.rpc("pms_retry_delivery", { p_id: id }));
    },
    { changes: true },
  );
}
