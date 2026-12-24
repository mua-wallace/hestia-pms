import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/http";
import { userSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/**
 * The link in a confirmation or password-reset email lands here: start the
 * session, take up any invitations, then go on (`next`, a path on this site;
 * a reset goes to /reset-password).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const asked = url.searchParams.get("next") ?? "";
  const next = type === "recovery" ? "/reset-password" : asked.startsWith("/") && !asked.startsWith("//") ? asked : "/front-desk";
  const sb = await userSupabase();
  const { error } = code
    ? await sb.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await sb.auth.verifyOtp({ token_hash: tokenHash, type })
      : { error: new Error("missing code") };
  const origin = publicOrigin(request);
  if (error) return NextResponse.redirect(new URL(`/sign-in?error=${encodeURIComponent("That link has expired or was already used. Sign in, or ask for a new one.")}`, origin));
  await sb.rpc("pms_accept_invites");
  return NextResponse.redirect(new URL(next, origin));
}
