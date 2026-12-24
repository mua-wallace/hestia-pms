import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/*
 * Keeps the staff's Supabase session fresh (cookies) and sends anyone signed
 * out to /sign-in. The landing page (/), the guest's booking page, the sign-in pages and the API
 * stay open here: API routes answer 401 themselves, and Hestia's read API
 * has its own key.
 */
const OPEN = [/^\/$/, /^\/book(\/|$)/, /^\/sign-in$/, /^\/auth\//, /^\/api\//, /^\/sample-rooms\//];

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const sb = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await sb.auth.getClaims();
  const path = request.nextUrl.pathname;
  if (!data?.claims && !OPEN.some((r) => r.test(path))) {
    const to = request.nextUrl.clone();
    to.pathname = "/sign-in";
    to.search = path === "/" ? "" : `?next=${encodeURIComponent(path)}`;
    return NextResponse.redirect(to);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico)$).*)"],
};
