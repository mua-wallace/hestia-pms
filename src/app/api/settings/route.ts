import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { connectionCode } from "@/lib/link";
import { sign } from "@/lib/outbox";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

type Settings = { hotel_name: string; slug: string; time_zone: string; check_in_from: string; check_out_by: string; turndown_from: string; webhook_url: string; currency: string; hestia: unknown };

async function read() {
  const { sb, property } = await staffApi(["owner", "manager"]);
  const [s, k] = await Promise.all([sb.rpc("pms_settings", { p_property: property }), sb.rpc("pms_keys", { p_property: property })]);
  return { ...(must(s) as Settings), ...(must(k) as { webhook_secret: string; api_key: string }) };
}

export async function GET() {
  return handle(read);
}

/**
 * Change settings; or {"action": "new_secret" | "new_api_key" | "test"};
 * or, for Hestia (step 4), "connect_code" | "copy_hestia_rooms" | "hestia_disconnect".
 */
export async function POST(request: Request) {
  return handle(
    async () => {
      const { sb, property } = await staffApi(["owner", "manager"]);
      const b = await body(request);
      if (b.action === "new_secret") must(await sb.rpc("pms_new_key", { p_property: property, p_which: "webhook_secret" }));
      else if (b.action === "new_api_key") must(await sb.rpc("pms_new_key", { p_property: property, p_which: "api_key" }));
      else if (b.action === "test") return ping();
      else if (b.action === "connect_code") {
        const c = must(await sb.rpc("pms_new_connect_code", { p_property: property })) as { code: string; expires_at: string };
        return { code: connectionCode(process.env.PMS_PUBLIC_URL || new URL(request.url).origin, c.code), expires_at: c.expires_at };
      } else if (b.action === "copy_hestia_rooms") return { copied: must(await sb.rpc("pms_copy_hestia_rooms", { p_property: property })), ...(await read()) };
      else if (b.action === "hestia_disconnect") must(await sb.rpc("pms_hestia_disconnect", { p_property: property }));
      else {
        const patch = Object.fromEntries(
          ["hotel_name", "time_zone", "check_in_from", "check_out_by", "turndown_from", "webhook_url", "currency"].filter((k) => b[k] !== undefined).map((k) => [k, String(b[k])]),
        );
        must(await sb.rpc("pms_save_settings", { p_property: property, p: patch }));
      }
      return read();
    },
    { changes: true },
  );
}

/** A signed "ping": does Hestia answer, and does it accept our signature? */
async function ping() {
  const s = await read();
  if (!s.webhook_url) throw new PmsError("Add Hestia's webhook address first.");
  const payload = JSON.stringify({ id: crypto.randomUUID(), type: "ping", created_at: new Date().toISOString(), property: s.hotel_name });
  const started = Date.now();
  try {
    const res = await fetch(s.webhook_url, {
      method: "POST",
      headers: { "content-type": "application/json", "hestia-pms-event": "ping", "hestia-pms-signature": sign(s.webhook_secret, Math.floor(Date.now() / 1000), payload) },
      body: payload,
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    return { ok: res.ok, status: res.status, ms: Date.now() - started, body: (await res.text()).slice(0, 300) };
  } catch (e) {
    return { ok: false, status: null, ms: Date.now() - started, body: e instanceof Error ? e.message : String(e) };
  }
}
