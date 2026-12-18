import { NextResponse, type NextRequest } from "next/server";

/*
 * When PMS_PASSWORD is set (any server others can reach), the front desk and
 * its API ask for it (user "frontdesk"). The guest's booking page, its two
 * API calls and the read API (its own key) stay open.
 */
const OPEN = [/^\/book(\/|$)/, /^\/api\/book$/, /^\/api\/availability$/, /^\/api\/v1\//, /^\/_next\//, /^\/favicon/];

export function proxy(request: NextRequest) {
  const password = process.env.PMS_PASSWORD;
  if (!password || OPEN.some((r) => r.test(request.nextUrl.pathname))) return NextResponse.next();
  const header = request.headers.get("authorization") ?? "";
  const [user, pass] = header.startsWith("Basic ") ? atob(header.slice(6)).split(":") : [];
  if (user === "frontdesk" && pass === password) return NextResponse.next();
  return new NextResponse("Sign in to the test PMS.", { status: 401, headers: { "www-authenticate": 'Basic realm="Hestia test PMS"' } });
}
