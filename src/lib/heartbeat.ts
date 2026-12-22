import "server-only";
import { channexBeat } from "./channex";
import { deliverDue } from "./outbox";
import { serviceSupabase } from "./supabase";

const g = globalThis as unknown as { __pmsHeartbeat?: NodeJS.Timeout };

/**
 * Every 20 seconds: the clock moves stays along at every hotel (Arrival →
 * Stayover → Turndown → Departure, pms_tick), then due webhooks are posted.
 */
export function startHeartbeat() {
  if (g.__pmsHeartbeat) return;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    console.error("[pms] SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL is not set: no clock, no webhooks.");
    return;
  }
  if (process.env.NODE_ENV === "production" && !process.env.PMS_PUBLIC_URL) {
    console.warn("[pms] PMS_PUBLIC_URL is not set: connection codes and sign-in links use the address each request came in on.");
  }
  const beat = async () => {
    try {
      const { error } = await serviceSupabase().rpc("pms_tick");
      if (error) console.error("[pms] clock", error.message);
      await deliverDue();
    } catch (e) {
      console.error("[pms] heartbeat", e instanceof Error ? e.message : e);
    }
    // Channex (step 7): ARI out, bookings in. Its own failures never stop the clock.
    await channexBeat().catch((e) => console.error("[pms] channex", e instanceof Error ? e.message : e));
  };
  g.__pmsHeartbeat = setInterval(() => void beat(), 20_000);
  setTimeout(() => void beat(), 1_000);
}
