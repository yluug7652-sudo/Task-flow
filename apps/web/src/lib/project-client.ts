import * as S from "@taskflow/shared";
import type { TaskEnginePage } from "@taskflow/shared";
export type Page<T> = TaskEnginePage<T>;
export type Membership = {
  id: string;
  role: string;
  organization: { id: string; name: string };
};
export type WorkspaceItem = { id: string; name: string; visibility: string };
export type { ProjectItem, ColumnItem } from "@taskflow/shared";
type ProjectItem = S.ProjectItem;
type ColumnItem = S.ColumnItem;
export type BoardTask = S.BoardTask;
export type Board = {
  project: ProjectItem;
  columns: ColumnItem[];
  tasks: BoardTask[];
  pageInfo: { hasMore: boolean; nextCursor: string | null };
};
export type ProjectMember = S.ProjectMemberItem;
export type Activity = { id: string; action: string; createdAt: string };
export type Dependency = { id: string; dependsOnTaskId: string; title: string };
export const emptyPage = <T>(): Page<T> => ({
  data: [],
  pageInfo: { hasMore: false, nextCursor: null },
});
export const projectRoles = {
  MANAGER: "Руководитель",
  CONTRIBUTOR: "Участник",
  VIEWER: "Наблюдатель",
} as const;
export async function projectRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    const suffix = path.split("/projects")[1];
    const schema = path.endsWith("/workspaces")
      ? S.workspaceCreateSchema
      : suffix === ""
        ? S.projectCreateSchema
        : method === "DELETE"
          ? S.projectVersionSchema
          : /\/board\/move$/.test(path)
            ? S.boardMoveSchema
            : /\/columns\/order$/.test(path)
              ? S.projectColumnOrderSchema
              : /\/columns$/.test(path)
                ? S.projectColumnCreateSchema
                : /\/columns\//.test(path)
                  ? S.projectColumnUpdateSchema
                  : /\/members$/.test(path)
                    ? S.projectMemberCreateSchema
                    : /\/members\//.test(path)
                      ? S.projectMemberUpdateSchema
                      : /\/dependencies$/.test(path)
                        ? S.projectDependencySchema
                        : /\/attach$/.test(path)
                          ? S.projectTaskAttachSchema
                          : /\/tasks$/.test(path)
                            ? S.projectTaskCreateSchema
                            : S.projectUpdateSchema;
    const parsed = schema.safeParse(body);
    if (!parsed.success)
      throw new Error("Проверьте поля формы: название, email, версию и срок.");
    body = parsed.data;
    const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
    if (!csrf.ok)
      throw new Error("Не удалось проверить сессию. Повторите попытку.");
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = (await csrf.json()).token;
  }
  const response = await fetch("/api" + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? "Слишком много запросов. Подождите минуту."
        : (data.error?.message ??
            data.message ??
            "Не удалось выполнить действие"),
    );
  return data as T;
}
export function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Не удалось выполнить действие";
}
export function projectPath(org: string, id?: string) {
  return `/organizations/${encodeURIComponent(org)}/projects${id ? "/" + encodeURIComponent(id) : ""}`;
}
export function projectUrl(p: Pick<ProjectItem, "id" | "organizationId">) {
  return `/projects/${p.id}?org=${encodeURIComponent(p.organizationId)}`;
}
export function previewMove(
  tasks: BoardTask[],
  taskId: string,
  columnId: string,
  beforeTaskId: string | null,
  status: BoardTask["status"],
) {
  const moving = tasks.find((t) => t.id === taskId);
  if (!moving) return tasks;
  const next = tasks.filter((t) => t.id !== taskId),
    index = beforeTaskId ? next.findIndex((t) => t.id === beforeTaskId) : -1;
  const updated = { ...moving, columnId, status };
  if (index < 0) next.push(updated);
  else next.splice(index, 0, updated);
  return next.map((t, i) => ({ ...t, position: String(i) }));
}
