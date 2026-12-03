import { NextRequest, NextResponse } from "next/server";
const publicPaths = new Set([
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/resend-verification",
  // PHASE7: the page itself is public so an unauthenticated invitee sees safe guidance;
  // every invitation API call still requires a verified session.
  "/invite",
]);
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (publicPaths.has(path) || path.startsWith("/api/"))
    return NextResponse.next();
  try {
    const result = await fetch(
      (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") + "/auth/me",
      {
        headers: { cookie: req.headers.get("cookie") ?? "" },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (result.status === 401)
      return NextResponse.redirect(new URL("/login", req.url));
    if (!result.ok)
      return new NextResponse("Сервис входа временно недоступен", {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    const res = NextResponse.next();
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch {
    return new NextResponse("Сервис входа временно недоступен", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|woff2)$).*)",
  ],
};
