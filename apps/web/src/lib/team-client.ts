import * as S from "@taskflow/shared";
export type {
  TeamMember,
  TeamInvitation,
  TeamWorkspace,
  OrganizationOverview,
  InvitationPreview,
} from "@taskflow/shared";
export type Page<T> = {
  data: T[];
  pageInfo: { hasMore: boolean; nextCursor: string | null };
};
export const roleLabels: Record<string, string> = {
  OWNER: "Владелец",
  ADMIN: "Администратор",
  MEMBER: "Участник",
  GUEST: "Гость",
};
export const workspaceRoleLabels: Record<string, string> = {
  ADMIN: "Администратор",
  MEMBER: "Участник",
  VIEWER: "Наблюдатель",
};
export const statusLabels: Record<string, string> = {
  ACTIVE: "Активен",
  SUSPENDED: "Деактивирован",
  REMOVED: "Удалён",
  PENDING: "Ожидает ответа",
  ACCEPTED: "Принято",
  DECLINED: "Отклонено",
  REVOKED: "Отозвано",
  EXPIRED: "Истекло",
};
export class TeamRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
  ) {
    super(message);
  }
}
/** Same-origin BFF call with session-bound CSRF for mutations. UI validation is UX only. */
export async function teamRequest<T>(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
    if (!csrf.ok)
      throw new TeamRequestError("Не удалось проверить сессию. Повторите попытку.", csrf.status);
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = (await csrf.json()).token;
  }
  const response = await fetch("/api" + path, {
    method,
    headers,
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    cache: "no-store",
  });
  let data: { error?: { message?: string; reason?: string }; message?: string };
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok)
    throw new TeamRequestError(
      response.status === 429
        ? (data.error?.message ?? "Слишком много запросов. Подождите минуту.")
        : (data.error?.message ?? data.message ?? "Не удалось выполнить действие"),
      response.status,
      data.error?.reason,
    );
  return data as T;
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : "Не удалось выполнить действие";
}
export const orgPath = (org: string, suffix = "") =>
  `/organizations/${encodeURIComponent(org)}${suffix}`;
export function formatDate(value: string | null | undefined) {
  return value
    ? new Date(value).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" })
    : "—";
}
/**
 * Switches the server-side organization/workspace context and performs a FULL navigation to a
 * section root: every client cache/state of the previous organization is discarded and no stale
 * resource id from the old organization stays in the URL.
 */
export async function switchContext(
  input: { organizationId?: string; workspaceId?: string | null },
  to?: string,
) {
  const response = await fetch("/api/context", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Не удалось переключить контекст");
  const target =
    to ?? "/" + (window.location.pathname.split("/").filter(Boolean)[0] ?? "");
  window.location.assign(target);
}
export const schemas = S;
