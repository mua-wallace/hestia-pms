import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { PROPERTY_COOKIE } from "@/lib/session";
import { userSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const sb = await userSupabase();
  await sb.auth.signOut();
  (await cookies()).delete(PROPERTY_COOKIE);
  return NextResponse.redirect(new URL("/sign-in", request.url), { status: 303 });
}
