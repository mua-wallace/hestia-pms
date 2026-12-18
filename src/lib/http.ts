import "server-only";
import { NextResponse } from "next/server";
import { announce } from "./bus";
import { PmsError } from "./reservations";

/** A route's body, with the PMS's errors as JSON and the desks told about the change. */
export async function handle<T>(fn: () => T | Promise<T>, opts: { announce?: boolean } = {}) {
  try {
    const out = await fn();
    if (opts.announce) announce("reservation");
    return NextResponse.json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof PmsError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[pms]", e);
    return NextResponse.json({ error: "Something went wrong in the PMS." }, { status: 500 });
  }
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new PmsError("Expected a JSON object.");
  return b as Record<string, unknown>;
}

export const who = (request: Request) => (request.headers.get("x-pms-user")?.slice(0, 40) || "Front desk").trim();
