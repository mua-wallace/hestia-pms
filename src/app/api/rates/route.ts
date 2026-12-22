import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";
import { isDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/** The rates calendar: ?from=YYYY-MM-DD&days=14 (everyone at the hotel may look). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  return handle(async () => {
    const { sb, property } = await staffApi();
    const from = url.searchParams.get("from");
    const days = Number(url.searchParams.get("days") ?? 14);
    if (!isDate(from)) throw new PmsError("Pick a first night.");
    return must(await sb.rpc("pms_rate_grid", { p_property: property, p_from: from, p_days: days }));
  });
}

/**
 * {"action": "set", "types", "from", "to", "weekdays"?, "price"?, "min_stay"?, "closed"?}: change many nights.
 * {"action": "base", "types": [{"code", "base_price", "base_min_stay"}]}: the standard of each type.
 * Owners and managers only.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const { sb, property } = await staffApi(["owner", "manager"]);
    const { action, ...b } = await body(request);
    if (action === "set") return { nights: must(await sb.rpc("pms_set_rates", { p_property: property, p: b })) };
    if (action === "base") {
      must(await sb.rpc("pms_set_base_rates", { p_property: property, p: b.types }));
      return { ok: true };
    }
    throw new PmsError("Unknown action.");
  });
}
