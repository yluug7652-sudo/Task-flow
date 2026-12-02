import { NextRequest, NextResponse } from "next/server";
export const dynamic = "force-dynamic";
async function proxy(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  if (!(
    path[0] === "auth" ||
    (path[0] === "organizations" && path[2] === "context" && path.length === 3)
  ))
    return NextResponse.json({ message: "Not found" }, { status: 404 });
  const headers = new Headers();
  for (const h of ["cookie", "origin", "content-type", "x-csrf-token"]) {
    const value = req.headers.get(h);
    if (value) headers.set(h, value);
  }
  const body = req.method === "POST" ? await req.text() : undefined;
  if (body && Buffer.byteLength(body) > 16384)
    return NextResponse.json({ message: "Request too large" }, { status: 413 });
  try {
    const upstream = await fetch(
      (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") +
        "/" +
        path.map(encodeURIComponent).join("/"),
      {
        method: req.method,
        headers,
        body,
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      },
    );
    const out = new NextResponse(await upstream.text(), {
      status: upstream.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
    for (const cookie of upstream.headers.getSetCookie())
      out.headers.append("Set-Cookie", cookie);
    const retry = upstream.headers.get("Retry-After");
    if (retry) out.headers.set("Retry-After", retry);
    return out;
  } catch {
    return NextResponse.json(
      { message: "Сервис входа временно недоступен" },
      { status: 503 },
    );
  }
}
export { proxy as GET, proxy as POST };
