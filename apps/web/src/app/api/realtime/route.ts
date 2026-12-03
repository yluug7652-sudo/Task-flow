import { NextRequest } from "next/server";
export const dynamic = "force-dynamic";
/**
 * PHASE8 same-origin realtime bridge: streams the API's authenticated SSE endpoint to the browser.
 * Only the session cookie is forwarded; the browser never talks to the API origin directly.
 * Closing the tab aborts the upstream request (req.signal).
 */
export async function GET(req: NextRequest) {
  try {
    const upstream = await fetch((process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") + "/realtime/stream", {
      headers: { cookie: req.headers.get("cookie") ?? "", accept: "text/event-stream" },
      cache: "no-store",
      redirect: "manual",
      signal: req.signal,
    });
    if (!upstream.ok || !upstream.body)
      return new Response(JSON.stringify({ message: "Поток событий недоступен" }), {
        status: upstream.status === 401 || upstream.status === 429 ? upstream.status : 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return new Response(JSON.stringify({ message: "Поток событий временно недоступен" }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }
}
