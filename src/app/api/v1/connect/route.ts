import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { clientAddress, limiter } from "@/lib/limit";
import { serviceSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const allowed = limiter(20, 10 * 60_000);

/**
 * Hestia connects in one step: it sends the one-time code from the
 * connection code an owner or manager made on the Connection page, and where
 * the PMS should post its webhooks. The answer is everything Hestia keeps.
 *   POST /api/v1/connect  {"code", "webhook_url", "hotel"}
 *   → {"name", "api_key", "webhook_secret"}; 401 wrong, used or expired code.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!allowed(clientAddress(request.headers))) throw new PmsError("Too many tries. Wait a few minutes.", 429);
    const b = await body(request);
    if (typeof b.code !== "string" || typeof b.webhook_url !== "string") throw new PmsError("Send code and webhook_url.");
    return must(
      await serviceSupabase().rpc("pms_hestia_connect", {
        p_code: b.code,
        p_webhook_url: b.webhook_url,
        p_hotel: typeof b.hotel === "string" ? b.hotel : "",
      }),
    );
  });
}
