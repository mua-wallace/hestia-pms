import "server-only";
import { createHmac } from "node:crypto";
import { serviceSupabase } from "./supabase";

/*
 * Webhooks to Hestia. The database writes each change to the outbox
 * (deliveries) in the same transaction as the change; this worker posts
 * them, signed, oldest first. pms_claim_deliveries holds each one for two
 * minutes, so several servers never post the same delivery.
 *
 *   POST <webhook_url>
 *   Hestia-PMS-Event: reservation.updated
 *   Hestia-PMS-Delivery: <uuid>
 *   Hestia-PMS-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>
 */

const TIMEOUT_MS = 10_000;

export function sign(secret: string, timestamp: number, body: string): string {
  return `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

type Claimed = { id: string; event: string; payload: string; attempts: number; webhook_url: string; webhook_secret: string };

const g = globalThis as unknown as { __pmsDelivering?: boolean; __pmsAgain?: boolean; __pmsWake?: NodeJS.Timeout };

/** A change was just saved: post it now rather than at the next heartbeat. */
export function kickDeliveries() {
  queueMicrotask(() => void deliverDue().catch((e) => console.error("[pms] webhooks", e)));
}

/** Posts every due delivery. One runner per server. */
export async function deliverDue(): Promise<void> {
  if (g.__pmsDelivering) {
    g.__pmsAgain = true;
    return;
  }
  g.__pmsDelivering = true;
  try {
    do {
      g.__pmsAgain = false;
      const { data, error } = await serviceSupabase().rpc("pms_claim_deliveries", { p_limit: 20 });
      if (error) throw error;
      const due = (data ?? []) as Claimed[];
      for (const d of due) await deliverOne(d);
      if (due.length === 20) g.__pmsAgain = true;
    } while (g.__pmsAgain);
  } finally {
    g.__pmsDelivering = false;
    await wakeForNext().catch(() => {});
  }
}

/** Wake up when the next retry is due, not at the next heartbeat. */
async function wakeForNext() {
  clearTimeout(g.__pmsWake);
  const { data } = await serviceSupabase().from("deliveries").select("next_at").eq("state", "pending").order("next_at").limit(1).maybeSingle();
  if (!data) return;
  const ms = Math.max(200, Math.min(Date.parse(data.next_at) - Date.now(), 60_000));
  g.__pmsWake = setTimeout(() => void deliverDue().catch((e) => console.error("[pms] webhooks", e)), ms);
  g.__pmsWake.unref?.();
}

async function deliverOne(d: Claimed) {
  const attempt = d.attempts + 1;
  const t = Math.floor(Date.now() / 1000);
  let status: number | null = null;
  let error: string | null = null;
  let response: string | null = null;
  try {
    const res = await fetch(d.webhook_url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "HestiaPMS/1.0",
        "hestia-pms-event": d.event,
        "hestia-pms-delivery": d.id,
        "hestia-pms-attempt": String(attempt),
        "hestia-pms-signature": sign(d.webhook_secret, t, d.payload),
      },
      body: d.payload,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    status = res.status;
    response = (await res.text().catch(() => "")).slice(0, 500) || null;
    if (!res.ok) error = `Hestia answered ${res.status}.`;
  } catch (e) {
    error = e instanceof Error ? (e.name === "TimeoutError" ? `No answer within ${TIMEOUT_MS / 1000} s.` : e.message) : String(e);
  }
  const { error: saveError } = await serviceSupabase().rpc("pms_delivery_result", {
    p_id: d.id,
    p_attempt: attempt,
    p_status: status,
    p_error: error,
    p_response: response,
  });
  if (saveError) console.error("[pms] delivery result", saveError);
}
