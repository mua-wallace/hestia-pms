import "server-only";
import { NextResponse } from "next/server";
import { fromDb, PmsError } from "./errors";
import { kickDeliveries } from "./outbox";

/** A route's body, with the PMS's errors as JSON. After a change, the webhook worker is woken. */
export async function handle<T>(fn: () => T | Promise<T>, opts: { changes?: boolean } = {}) {
  try {
    const out = await fn();
    if (opts.changes) kickDeliveries();
    return NextResponse.json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof PmsError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e && typeof e === "object" && "message" in e && "code" in e) {
      const err = fromDb(e as { code?: string; message: string });
      if (err.status === 500) console.error("[pms]", e);
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[pms]", e);
    return NextResponse.json({ error: "Something went wrong in the PMS." }, { status: 500 });
  }
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new PmsError("Expected a JSON object.");
  return b as Record<string, unknown>;
}

/**
 * The PMS's public address: PMS_PUBLIC_URL when set (behind a proxy such as
 * Elestio's, the request may carry the internal address), else the request's.
 */
export function publicOrigin(request: Request): string {
  const configured = process.env.PMS_PUBLIC_URL?.trim().replace(/\/+$/, "");
  return configured || new URL(request.url).origin;
}

/** Throws the database's refusal; returns the data. */
export function must<T>(r: { data: T; error: { code?: string; message: string } | null }): T {
  if (r.error) throw fromDb(r.error);
  return r.data;
}

/** Like must, for a list: never null. */
export function list<T>(r: { data: T[] | null; error: { code?: string; message: string } | null }): T[] {
  return must(r) ?? [];
}
