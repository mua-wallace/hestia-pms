import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { announce } from "./bus";
import { db, settings } from "./db";

/*
 * Webhooks to Hestia. Every change to a stay is written here in the same
 * transaction as the change (an outbox), then posted, signed, in order.
 * Each event carries the whole stay as it is now, so a newer event replaces
 * one that hasn't gone yet, and a retry can never undo a later change.
 *
 *   POST <webhook_url>
 *   Hestia-PMS-Event: reservation.updated
 *   Hestia-PMS-Delivery: <uuid>
 *   Hestia-PMS-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>
 */

/** Waits after each failed try: 5 s, 15 s, 1 min, 5 min, 15 min, 30 min, 1 h; then it stops. */
const BACKOFF_S = [5, 15, 60, 300, 900, 1800, 3600];
const TIMEOUT_MS = 10_000;

export type Delivery = {
  id: string;
  reservation_id: number;
  reference: string;
  event: string;
  reason: string;
  state: "pending" | "delivered" | "failed" | "superseded";
  attempts: number;
  next_at: string;
  last_status: number | null;
  last_error: string | null;
  last_response: string | null;
  created_at: string;
  delivered_at: string | null;
};

export function sign(secret: string, timestamp: number, body: string): string {
  return `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** Called inside the change's transaction. */
export function enqueue(reservationId: number, event: string, reason: string, reservation: unknown) {
  const id = randomUUID();
  const s = settings();
  const payload = JSON.stringify({ id, type: event, created_at: new Date().toISOString(), property: s.hotel_name, reservation });
  db()
    .prepare("UPDATE deliveries SET state = 'superseded', last_error = coalesce(last_error, 'A newer change replaced it.') WHERE reservation_id = ? AND state IN ('pending', 'failed')")
    .run(reservationId);
  db().prepare("INSERT INTO deliveries (id, reservation_id, event, reason, payload) VALUES (?, ?, ?, ?, ?)").run(id, reservationId, event, reason, payload);
  queueMicrotask(() => void deliverDue());
}

export function deliveries(limit = 200): Delivery[] {
  return db()
    .prepare(
      `SELECT d.id, d.reservation_id, r.reference, d.event, d.reason, d.state, d.attempts, d.next_at, d.last_status, d.last_error, d.last_response, d.created_at, d.delivered_at
         FROM deliveries d JOIN reservations r ON r.id = d.reservation_id ORDER BY d.created_at DESC LIMIT ?`,
    )
    .all(limit) as Delivery[];
}

export function payloadOf(id: string): string | null {
  return (db().prepare("SELECT payload FROM deliveries WHERE id = ?").get(id) as { payload: string } | undefined)?.payload ?? null;
}

/** The latest delivery of each stay: the front desk's "in Hestia" mark. */
export function lastDeliveries(): Map<number, Pick<Delivery, "state" | "last_error" | "attempts" | "delivered_at">> {
  const rows = db()
    .prepare(
      `SELECT reservation_id, state, last_error, attempts, delivered_at FROM deliveries d
        WHERE created_at = (SELECT max(created_at) FROM deliveries WHERE reservation_id = d.reservation_id)`,
    )
    .all() as (Pick<Delivery, "state" | "last_error" | "attempts" | "delivered_at"> & { reservation_id: number })[];
  return new Map(rows.map(({ reservation_id, ...d }) => [reservation_id, d]));
}

export function retryNow(id: string) {
  db().prepare("UPDATE deliveries SET state = 'pending', next_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND state = 'failed'").run(id);
  void deliverDue();
}

const g = globalThis as unknown as { __pmsDelivering?: boolean; __pmsAgain?: boolean; __pmsWake?: NodeJS.Timeout };

/** Everything waiting goes now (the webhook address was just set). */
export function sendWaitingNow() {
  db().prepare("UPDATE deliveries SET next_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE state = 'pending'").run();
  void deliverDue();
}

/** Wake up exactly when the next retry is due, not at the next heartbeat. */
function wakeForNext() {
  clearTimeout(g.__pmsWake);
  const next = db().prepare("SELECT min(next_at) AS at FROM deliveries WHERE state = 'pending'").get() as { at: string | null };
  if (!next.at) return;
  const ms = Math.max(50, Math.min(Date.parse(next.at) - Date.now(), 60_000));
  g.__pmsWake = setTimeout(() => void deliverDue(), ms);
  g.__pmsWake.unref?.();
}

/** Posts every due delivery, oldest first. One runner at a time. */
export async function deliverDue(): Promise<void> {
  if (g.__pmsDelivering) {
    g.__pmsAgain = true;
    return;
  }
  g.__pmsDelivering = true;
  try {
    do {
      g.__pmsAgain = false;
      const due = db()
        .prepare("SELECT id, event, payload, attempts FROM deliveries WHERE state = 'pending' AND next_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now') ORDER BY created_at LIMIT 20")
        .all() as { id: string; event: string; payload: string; attempts: number }[];
      for (const d of due) await deliverOne(d);
      if (due.length === 20) g.__pmsAgain = true;
    } while (g.__pmsAgain);
  } finally {
    g.__pmsDelivering = false;
    wakeForNext();
  }
}

async function deliverOne(d: { id: string; event: string; payload: string; attempts: number }) {
  const s = settings();
  if (!s.webhook_url) {
    db().prepare("UPDATE deliveries SET last_error = 'No Hestia webhook address yet (Connection page).', next_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','+30 seconds') WHERE id = ?").run(d.id);
    return;
  }
  // Still the latest for its stay? (A newer change may have come in while this one waited.)
  const still = db().prepare("SELECT state FROM deliveries WHERE id = ?").get(d.id) as { state: string } | undefined;
  if (still?.state !== "pending") return;

  const attempt = d.attempts + 1;
  const t = Math.floor(Date.now() / 1000);
  let status: number | null = null;
  let error: string | null = null;
  let response: string | null = null;
  try {
    const res = await fetch(s.webhook_url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "HestiaTestPMS/0.1",
        "hestia-pms-event": d.event,
        "hestia-pms-delivery": d.id,
        "hestia-pms-attempt": String(attempt),
        "hestia-pms-signature": sign(s.webhook_secret, t, d.payload),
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

  if (!error) {
    db()
      .prepare("UPDATE deliveries SET state = 'delivered', attempts = ?, last_status = ?, last_error = NULL, last_response = ?, delivered_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND state = 'pending'")
      .run(attempt, status, response, d.id);
  } else {
    // 4xx other than 408/429: sending the same thing again won't help.
    const permanent = status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429;
    const wait = BACKOFF_S[attempt - 1];
    if (permanent || wait === undefined) {
      db().prepare("UPDATE deliveries SET state = 'failed', attempts = ?, last_status = ?, last_error = ?, last_response = ? WHERE id = ? AND state = 'pending'").run(attempt, status, error, response, d.id);
    } else {
      db()
        .prepare("UPDATE deliveries SET attempts = ?, last_status = ?, last_error = ?, last_response = ?, next_at = strftime('%Y-%m-%dT%H:%M:%fZ','now', ?) WHERE id = ? AND state = 'pending'")
        .run(attempt, status, error, response, `+${wait} seconds`, d.id);
    }
  }
  announce("delivery", d.id);
}
