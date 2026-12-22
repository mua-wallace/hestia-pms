/*
 * A per-address limit for the open endpoints (guest booking, Hestia's
 * connection exchange), kept in memory: one PMS server, so that is enough.
 */

export function limiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string, now = Date.now()): boolean => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return true;
  };
}

/**
 * The caller's address. Behind a proxy (Elestio's nginx appends the address
 * it saw), the last X-Forwarded-For entry is the one to trust; earlier ones
 * can be made up by the caller.
 */
export function clientAddress(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").map((s) => s.trim()).filter(Boolean).pop();
  return last || headers.get("x-real-ip") || "local";
}
