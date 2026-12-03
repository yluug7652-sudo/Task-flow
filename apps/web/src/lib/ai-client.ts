import type { AiAction, AiFeature, AiInsights, AiStatus, AiSuggestionItem } from "@taskflow/shared";
import { orgPath, teamRequest } from "./team-client";
export type { AiAction, AiFeature, AiInsights, AiStatus, AiSuggestionItem };
export type AiOptions = {
  role: string;
  tasks: { id: string; title: string; priority: string; dueAt: string | null; projectName: string | null }[];
  projects: { id: string; name: string; canWrite: boolean }[];
  workspaces: { id: string; name: string }[];
};
export type AiUsageReport = {
  since: string;
  plan: string;
  limits: AiStatus["limits"];
  monthRequests: number;
  monthTokens: number;
  spentUsd: number;
  budgetUsd: number;
  rows: { feature: string; source: "MODEL" | "RULES"; status: string; requests: number; inputTokens: number; outputTokens: number; costUsd: number }[];
};
export type ApplyResult = {
  suggestionId: string;
  status: "APPLIED";
  appliedAt: string;
  results: { actionId: string; type: AiAction["type"]; resourceType: string; resourceId: string }[];
};
export const featureLabels: Record<AiFeature, string> = {
  DAILY_PLANNING: "План на день",
  NATURAL_LANGUAGE_INPUT: "Задачи из текста",
  TASK_BREAKDOWN: "Разбивка на подзадачи",
  PRIORITY_ASSISTANT: "Приоритеты",
  SMART_SCHEDULING: "Умное расписание",
  PROJECT_ASSISTANT: "Ассистент проекта",
  PRODUCTIVITY_INSIGHTS: "Инсайты продуктивности",
};
export const priorityLabels: Record<string, string> = {
  NONE: "Без приоритета",
  LOW: "Низкий",
  MEDIUM: "Средний",
  HIGH: "Высокий",
  URGENT: "Срочно",
};
const ai = (org: string, suffix: string) => orgPath(org, "/ai" + suffix);
export const aiApi = {
  status: (org: string) => teamRequest<AiStatus>(ai(org, "/status")),
  options: (org: string) => teamRequest<AiOptions>(ai(org, "/options")),
  usage: (org: string) => teamRequest<AiUsageReport>(ai(org, "/usage")),
  settings: (org: string, enabled: boolean, version: number) => teamRequest<AiStatus>(ai(org, "/settings"), "PATCH", { enabled, version }),
  generate: (org: string, kind: "breakdown" | "parse" | "priorities" | "schedule" | "daily-plan" | "assistant", body: unknown) =>
    teamRequest<AiSuggestionItem>(ai(org, "/" + kind), "POST", body),
  insights: (org: string, days: number, timeZone: string) =>
    teamRequest<AiInsights>(ai(org, `/insights?days=${days}&timeZone=${encodeURIComponent(timeZone)}`)),
  insightsSummary: (org: string, days: number, timeZone: string) =>
    teamRequest<{ insights: AiInsights; suggestion: AiSuggestionItem }>(ai(org, "/insights/summary"), "POST", { days, timeZone }),
  apply: (org: string, id: string, actions: { id: string; title?: string }[]) =>
    teamRequest<ApplyResult>(ai(org, `/suggestions/${encodeURIComponent(id)}/apply`), "POST", { actions }),
  dismiss: (org: string, id: string) => teamRequest<AiSuggestionItem>(ai(org, `/suggestions/${encodeURIComponent(id)}/dismiss`), "POST", {}),
};
export function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
export function localToday(timeZone: string) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
export function formatRange(startsAt: string, endsAt: string, timeZone: string) {
  const day = new Date(startsAt).toLocaleDateString("ru-RU", { timeZone, weekday: "short", day: "numeric", month: "short" });
  const t = (v: string) => new Date(v).toLocaleTimeString("ru-RU", { timeZone, hour: "2-digit", minute: "2-digit" });
  return `${day}, ${t(startsAt)}–${t(endsAt)}`;
}
