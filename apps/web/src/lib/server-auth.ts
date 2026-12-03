import "server-only";
import { cookies } from "next/headers";
export const ORG_COOKIE = "taskflow_org";
export const WORKSPACE_COOKIE = "taskflow_ws";
export type Identity = {
  user: { id: string; email: string; displayName: string };
  organizations: {
    id: string;
    role: string;
    organization: { id: string; name: string };
  }[];
};
export async function currentUser() {
  const jar = await cookies();
  let identity: Identity;
  try {
    const response = await fetch(
      (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") + "/auth/me",
      {
        headers: { cookie: jar.toString() },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.status === 401) return null;
    if (!response.ok) throw new Error("Authentication service unavailable");
    identity = (await response.json()) as Identity;
  } catch {
    throw new Error("Сервис входа временно недоступен. Попробуйте позже.");
  }
  // PHASE7 organization context: the preference cookie only ORDERS the server-verified membership list
  // (every existing page defaults to organizations[0]); it never grants access by itself.
  const selected = jar.get(ORG_COOKIE)?.value;
  const index = identity.organizations.findIndex(
    (m) => m.organization.id === selected,
  );
  if (index > 0)
    identity.organizations = [
      identity.organizations[index]!,
      ...identity.organizations.filter((_, i) => i !== index),
    ];
  return identity;
}
export async function apiGet<T>(path: string): Promise<T> {
  const jar = await cookies();
  const r = await fetch(
    (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") + path,
    {
      headers: { cookie: jar.toString() },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!r.ok) {
    const error = new Error("API " + r.status) as Error & { status?: number };
    error.status = r.status;
    throw error;
  }
  return r.json() as Promise<T>;
}
/** Current organization + (optional) workspace context for the shell and team pages. */
export async function currentContext() {
  const identity = await currentUser();
  if (!identity) return null;
  const jar = await cookies();
  const org = identity.organizations[0] ?? null;
  let workspaces: { id: string; name: string; visibility: string }[] = [];
  let workspaceError = false;
  if (org) {
    try {
      workspaces = (
        await apiGet<{ data: { id: string; name: string; visibility: string }[] }>(
          `/organizations/${org.organization.id}/workspaces?limit=50`,
        )
      ).data;
    } catch {
      workspaceError = true;
    }
  }
  const ws = jar.get(WORKSPACE_COOKIE)?.value;
  const workspace = workspaces.find((w) => w.id === ws) ?? null;
  return { identity, org, workspaces, workspace, workspaceError };
}
