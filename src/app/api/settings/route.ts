import { randomBytes } from "node:crypto";
import { announce } from "@/lib/bus";
import { saveSettings, settings, type Settings } from "@/lib/db";
import { body, handle } from "@/lib/http";
import { sendWaitingNow, sign } from "@/lib/outbox";
import { PmsError } from "@/lib/reservations";
import { isTime } from "@/lib/time";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(() => settings());
}

/** Change settings; or {"action": "new_secret" | "new_api_key" | "test"}. */
export async function POST(request: Request) {
  return handle(async () => {
    const b = await body(request);
    if (b.action === "new_secret") saveSettings({ webhook_secret: `whsec_${randomBytes(24).toString("base64url")}` });
    else if (b.action === "new_api_key") saveSettings({ api_key: `pms_${randomBytes(24).toString("base64url")}` });
    else if (b.action === "test") return ping();
    else {
      const patch: Partial<Settings> = {};
      if (b.hotel_name !== undefined) {
        const v = String(b.hotel_name).trim();
        if (!v || v.length > 80) throw new PmsError("The hotel name must be 1 to 80 characters.");
        patch.hotel_name = v;
      }
      if (b.time_zone !== undefined) {
        try {
          new Intl.DateTimeFormat("en", { timeZone: String(b.time_zone) });
        } catch {
          throw new PmsError(`"${b.time_zone}" isn't a time zone (for example Europe/Zurich).`);
        }
        patch.time_zone = String(b.time_zone);
      }
      for (const k of ["check_in_from", "check_out_by", "turndown_from"] as const) {
        if (b[k] === undefined) continue;
        if (!isTime(b[k])) throw new PmsError("Times look like 18:00.");
        patch[k] = b[k] as string;
      }
      if (b.webhook_url !== undefined) {
        const v = String(b.webhook_url).trim();
        if (v) {
          let u: URL;
          try {
            u = new URL(v);
          } catch {
            throw new PmsError("The webhook address must be a full https:// address.");
          }
          if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) {
            throw new PmsError("The webhook address must use https:// (http:// only for localhost).");
          }
        }
        patch.webhook_url = v;
      }
      saveSettings(patch);
      if (patch.webhook_url) sendWaitingNow();
    }
    announce("settings");
    return settings();
  });
}

/** A signed "ping": does Hestia answer, and does it accept our signature? */
async function ping() {
  const s = settings();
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
