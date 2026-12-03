import { NextRequest, NextResponse } from "next/server";
export const dynamic = "force-dynamic";
async function proxy(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  if (!(
    path[0] === "auth" ||
    // PHASE7 team workspace: own invitations inbox/accept, org create/overview and team resources.
    path[0] === "invitations" ||
    // PHASE8: own notification preferences (user level).
    (path[0] === "notification-preferences" && path.length === 1) ||
    (path[0] === "organizations" && path.length <= 2) ||
    (path[0] === "organizations" &&
      (path[2] === "calendar" ||
        path[2] === "members" ||
        path[2] === "invitations" ||
        path[2] === "audit" ||
        path[2] === "notifications" ||
        path[2] === "delivery" ||
        // PHASE9: TASKFLOW AI (status, generation, confirmation-gated apply).
        path[2] === "ai" ||
        (path[2] === "leave" && path.length === 3) ||
        (path[2] === "ownership-transfer" && path.length === 3) ||
        path[2] === "tasks" ||
        path[2] === "projects" ||
        path[2] === "workspaces" ||
        (path[2] === "context" && path.length === 3)))
  ))
    return NextResponse.json({ message: "Not found" }, { status: 404 });
  const headers = new Headers();
  for (const h of ["cookie", "origin", "content-type", "x-csrf-token"]) {
    const value = req.headers.get(h);
    if (value) headers.set(h, value);
  }
  let body: string | undefined;
  if (["POST", "PATCH", "DELETE"].includes(req.method)) {
    // Bound streaming bodies too: never buffer an arbitrarily large req.text().
    const reader = req.body?.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 65536) {
          await reader.cancel();
          return NextResponse.json(
            { message: "Request too large" },
            { status: 413 },
          );
        }
        chunks.push(chunk.value);
      }
    }
    body = Buffer.concat(chunks).toString("utf8");
  }
  try {
    const upstream = await fetch(
      (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") +
        "/" +
        path.map(encodeURIComponent).join("/") +
        req.nextUrl.search,
      {
        method: req.method,
        headers,
        body,
        cache: "no-store",
        redirect: "manual",
        // AI generation has its own server-side deadline (AI_TOTAL_TIMEOUT_MS ≤ 35s); keep a margin.
        signal: AbortSignal.timeout(path[2] === "ai" ? 40000 : 15000),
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
    const requestId = upstream.headers.get("X-Request-ID");
    if (requestId) out.headers.set("X-Request-ID", requestId);
    const retry = upstream.headers.get("Retry-After");
    if (retry) out.headers.set("Retry-After", retry);
    return out;
  } catch {
    return NextResponse.json(
      { message: "Сервис временно недоступен" },
      { status: 503 },
    );
  }
}
export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
