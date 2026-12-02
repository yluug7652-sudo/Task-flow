import type {
  TaskEngineItem,
  TaskEngineSubtask,
  TaskEngineComment,
  TaskEnginePage,
} from "@taskflow/shared";
export type {
  TaskEngineItem,
  TaskEngineSubtask,
  TaskEngineComment,
  TaskEnginePage,
};
export const taskStatusLabels = {
  BACKLOG: "Запланировано",
  TODO: "К выполнению",
  IN_PROGRESS: "В работе",
  DONE: "Готово",
  CANCELED: "Отменено",
} as const;
export const taskPriorityLabels = {
  NONE: "Без приоритета",
  LOW: "Низкий",
  MEDIUM: "Средний",
  HIGH: "Высокий",
  URGENT: "Срочный",
} as const;
export async function taskRequest<T>(
  org: string,
  path = "",
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
    if (!csrf.ok)
      throw new Error("Не удалось проверить сессию. Повторите попытку.");
    const { token } = await csrf.json();
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = token;
  }
  const response = await fetch(
    `/api/organizations/${encodeURIComponent(org)}/tasks${path}`,
    {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    },
  );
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
export function taskDate(value: string | null) {
  return value
    ? new Intl.DateTimeFormat("ru-RU", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }).format(new Date(value))
    : "Без срока";
}
export function toLocalInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}
