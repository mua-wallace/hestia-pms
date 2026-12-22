import { handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return handle(
    async () => {
      const { sb } = await staffApi();
      must(await sb.rpc("pms_resend", { p_id: id }));
    },
    { changes: true },
  );
}
