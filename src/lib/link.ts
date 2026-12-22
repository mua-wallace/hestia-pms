import { createHmac, timingSafeEqual } from "node:crypto";

/*
 * The link to Hestia (step 4). A connection code carries the PMS's address
 * and a one-time code, so Hestia needs nothing else:
 *   hpms_<base64url of {"u": "<PMS address>", "c": "<one-time code>"}>
 * Events Hestia sends are signed like the PMS's own webhooks:
 *   Hestia-PMS-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>
 */

export function connectionCode(origin: string, code: string): string {
  return `hpms_${Buffer.from(JSON.stringify({ u: origin.replace(/\/+$/, ""), c: code })).toString("base64url")}`;
}

export function readConnectionCode(text: string): { endpoint: string; code: string } | null {
  const m = /^hpms_([A-Za-z0-9_-]{10,600})$/.exec(text.trim());
  if (!m) return null;
  try {
    const v = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) as { u?: unknown; c?: unknown };
    if (typeof v.u !== "string" || typeof v.c !== "string" || !/^https?:\/\/[^\s/]+$/.test(v.u) || !/^[A-Za-z0-9_-]{20,80}$/.test(v.c)) return null;
    return { endpoint: v.u, code: v.c };
  } catch {
    return null;
  }
}

/** Checks a Hestia-PMS-Signature header: the right secret, at most 5 minutes old. */
export function verifySignature(header: string | null, body: string, secret: string, now = Date.now()): { ok: true } | { ok: false; error: string } {
  const parts = Object.fromEntries((header ?? "").split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !/^[0-9a-f]{64}$/.test(parts.v1 ?? "")) return { ok: false, error: "Missing or malformed signature." };
  if (Math.abs(now / 1000 - t) > 300) return { ok: false, error: "Signature too old." };
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"));
  if (!timingSafeEqual(want, Buffer.from(parts.v1))) return { ok: false, error: "Wrong signature." };
  return { ok: true };
}
