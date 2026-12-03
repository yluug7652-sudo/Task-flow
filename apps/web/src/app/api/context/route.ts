import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
export const dynamic = "force-dynamic";
const body = z.strictObject({
  organizationId: z.uuid().optional(),
  workspaceId: z.uuid().nullable().optional(),
});
const api = () => process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";
/**
 * PHASE7 context preference. Validates the organization against the caller's verified membership
 * list (and the workspace against the API's ACL) before storing an HttpOnly preference cookie.
 * The cookie is only a UI default: every API request is re-authorized by Nest.
 */
export async function POST(req: NextRequest) {
  // Same-origin only (cross-site forms cannot switch a victim's context); compared with Host.
  const origin = req.headers.get("origin");
  let sameOrigin: boolean;
  try {
    sameOrigin = !!origin && new URL(origin).host === req.headers.get("host");
  } catch {
    sameOrigin = false;
  }
  if (!sameOrigin)
    return NextResponse.json({ message: "Forbidden" }, { status: 403 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ message: "Invalid context" }, { status: 400 });
  const cookie = req.headers.get("cookie") ?? "";
  const me = await fetch(api() + "/auth/me", {
    headers: { cookie },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!me || me.status === 401)
    return NextResponse.json({ message: "Unauthenticated" }, { status: 401 });
  if (!me.ok) return NextResponse.json({ message: "Unavailable" }, { status: 503 });
  const identity = (await me.json()) as {
    organizations: { organization: { id: string } }[];
  };
  const current =
    parsed.data.organizationId ??
    req.cookies.get("taskflow_org")?.value ??
    identity.organizations[0]?.organization.id;
  if (!identity.organizations.some((m) => m.organization.id === current))
    return NextResponse.json({ message: "Organization unavailable" }, { status: 403 });
  const res = NextResponse.json({ organizationId: current });
  const options = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 60 * 60 * 24 * 180,
  };
  res.cookies.set("taskflow_org", current!, options);
  const ws = parsed.data.workspaceId;
  if (ws) {
    const check = await fetch(
      api() + `/organizations/${current}/workspaces/${ws}`,
      { headers: { cookie }, cache: "no-store", signal: AbortSignal.timeout(5000) },
    ).catch(() => null);
    if (!check?.ok)
      return NextResponse.json({ message: "Workspace unavailable" }, { status: 404 });
    res.cookies.set("taskflow_ws", ws, options);
  } else if (ws === null || parsed.data.organizationId) {
    // Changing organization always clears the workspace of the previous organization.
    res.cookies.set("taskflow_ws", "", { ...options, maxAge: 0 });
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}
