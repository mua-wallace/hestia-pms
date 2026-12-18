/*
 * The PMS's heartbeat, started once with the server: every 20 seconds the
 * clock moves stays along (Arrival → Stayover → Turndown → Departure) and
 * due webhooks are posted.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startHeartbeat } = await import("./lib/heartbeat");
  startHeartbeat();
}
