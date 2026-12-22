import { cookies } from "next/headers";
import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { getStaff, PROPERTY_COOKIE } from "@/lib/session";
import { userSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const remember = async (id: string) =>
  (await cookies()).set(PROPERTY_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });

/** Work on another of my hotels: {"id": "<property id>"}. */
export async function PUT(request: Request) {
  return handle(async () => {
    const staff = await getStaff();
    if (!staff) throw new PmsError("Sign in again.", 401);
    const { id } = await body(request);
    if (!staff.memberships.some((m) => m.propertyId === id)) throw new PmsError("You are not on the staff of that hotel.", 403);
    await remember(String(id));
  });
}

/** A new hotel, with me as its owner: {"name": "…", "time_zone": "Europe/Zurich"}. */
export async function POST(request: Request) {
  return handle(async () => {
    const sb = await userSupabase();
    const b = await body(request);
    const id = must(await sb.rpc("pms_create_property", { p_name: String(b.name ?? ""), p_time_zone: String(b.time_zone ?? "") })) as string;
    await remember(id);
    return { id };
  });
}
