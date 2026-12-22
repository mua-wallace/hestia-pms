import { handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";
import { isDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/** What a stay would cost, and anything against selling it: ?type=DBL&arrival=&departure= */
export async function GET(request: Request) {
  const url = new URL(request.url);
  return handle(async () => {
    const { sb, property } = await staffApi();
    const arrival = url.searchParams.get("arrival");
    const departure = url.searchParams.get("departure");
    if (!isDate(arrival) || !isDate(departure)) return { quote: null };
    return { quote: must(await sb.rpc("pms_quote", { p_property: property, p_type: url.searchParams.get("type") ?? "", p_arrival: arrival, p_departure: departure })) };
  });
}
