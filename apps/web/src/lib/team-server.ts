import "server-only";
import { redirect } from "next/navigation";
import { apiGet, currentContext } from "./server-auth";
import type { OrganizationOverview } from "@taskflow/shared";

export type TeamLoad =
  | { kind: "none" }
  | { kind: "error"; message: string }
  | {
      kind: "ok";
      overview: OrganizationOverview;
      org: string;
      workspaceId: string | null;
    };
/** Resolves the CURRENT organization (server-verified) and its overview for the team screens. */
export async function loadTeam(): Promise<TeamLoad> {
  const context = await currentContext();
  if (!context) redirect("/login");
  if (!context.org) return { kind: "none" };
  const org = context.org.organization.id;
  try {
    return {
      kind: "ok",
      org,
      overview: await apiGet<OrganizationOverview>(`/organizations/${org}`),
      workspaceId: context.workspace?.id ?? null,
    };
  } catch {
    return { kind: "error", message: "Не удалось загрузить данные организации. Обновите страницу." };
  }
}
export async function safe<T>(load: () => Promise<T>, fallback: T, message: string) {
  try {
    return { value: await load(), error: "" };
  } catch (e) {
    const status = (e as { status?: number }).status;
    return {
      value: fallback,
      error: status === 403 ? "Недостаточно прав для этого раздела." : message,
    };
  }
}
export const empty = { data: [], pageInfo: { hasMore: false, nextCursor: null } };
