import { handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Every stay of the hotel matching ?q= (name, email, phone, booking reference, the channel's booking number, room). */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  return handle(async () => {
    const { sb, property } = await staffApi();
    return { results: must(await sb.rpc("pms_search", { p_property: property, p_q: q })) };
  });
}
