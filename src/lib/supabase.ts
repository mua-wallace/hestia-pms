import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

/*
 * Hestia PMS's own Supabase project (not Hestia's). Staff use it through
 * their session: the database checks their role at each hotel. The service
 * client is for the server's own work only: the clock, the webhook worker,
 * the guest booking page and Hestia's read API.
 */

const url = () => {
  const v = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!v) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set (.env.local).");
  return v;
};

/** The signed-in person's client (cookies). */
export async function userSupabase(): Promise<SupabaseClient> {
  const jar = await cookies();
  return createServerClient(url(), process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) jar.set(name, value, options);
        } catch {
          // A server component can't set cookies; the proxy refreshes the session.
        }
      },
    },
  });
}

const g = globalThis as unknown as { __pmsService?: SupabaseClient };

/** The server's own client: bypasses RLS. Never sent to a browser. */
export function serviceSupabase(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set (.env.local).");
  return (g.__pmsService ??= createClient(url(), key, { auth: { persistSession: false, autoRefreshToken: false } }));
}
