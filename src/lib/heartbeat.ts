import "server-only";
import { deliverDue } from "./outbox";
import { serviceSupabase } from "./supabase";

const g = globalThis as unknown as { __pmsHeartbeat?: NodeJS.Timeout };

/**
 * Every 20 seconds: the clock moves stays along at every hotel (Arrival →
 * Stayover → Turndown → Departure, pms_tick), then due webhooks are posted.
 */
export function startHeartbeat() {
  if (g.__pmsHeartbeat) return;
  const beat = async () => {
    const { error } = await serviceSupabase().rpc("pms_tick");
    if (error) console.error("[pms] clock", error.message);
    await deliverDue().catch((e) => console.error("[pms] webhooks", e));
  };
  g.__pmsHeartbeat = setInterval(() => void beat(), 20_000);
  setTimeout(() => void beat(), 1_000);
}
