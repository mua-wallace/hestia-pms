import { channexApp, channexConfig, ChannexError, connectHotel } from "@/lib/channex";
import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The Channels page: whether this server has Channex, and the hotel's link to it. */
async function read() {
  const { sb, property } = await staffApi(["owner", "manager"]);
  const cfg = channexConfig();
  const status = must(await sb.rpc("pms_channex_status", { p_property: property }));
  return { configured: !!cfg, staging: cfg?.staging ?? false, app: cfg ? channexApp(cfg) : null, ...(status as object) };
}

export async function GET() {
  return handle(read);
}

/** {"action": "connect" | "full_sync" | "disconnect"}. */
export async function POST(request: Request) {
  return handle(async () => {
    const { sb, property } = await staffApi(["owner", "manager"]);
    const b = await body(request);
    if (b.action === "connect") {
      const cfg = channexConfig();
      if (!cfg) throw new PmsError("Channex isn't set up on this server (CHANNEX_API_KEY).", 503);
      const setup = must(await sb.rpc("pms_channex_setup", { p_property: property }));
      const done = await connectHotel(cfg, setup as Parameters<typeof connectHotel>[1]);
      // What was created is kept even when a later step failed, so it isn't created twice.
      if (done.link.property_id) must(await sb.rpc("pms_channex_link", { p_property: property, p: done.link }));
      if (done.error) {
        const refused = done.error instanceof ChannexError && done.error.status === 401;
        const what = refused ? "Channex refused this server's API key (CHANNEX_API_KEY)." : done.error.message;
        throw new PmsError(`${what}${done.result.created.length ? ` Created before this: ${done.result.created.join(", ")}.` : ""}`, 502);
      }
      return { connected: done.result, ...(await read()) };
    }
    if (b.action === "full_sync") must(await sb.rpc("pms_channex_full_sync", { p_property: property }));
    else if (b.action === "disconnect") must(await sb.rpc("pms_channex_disconnect", { p_property: property }));
    else throw new PmsError("Unknown action.");
    return read();
  });
}
