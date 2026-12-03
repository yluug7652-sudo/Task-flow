import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { calendarTimeZoneSchema } from "./calendar-engine";
import { taskPrioritySchema, taskStatusSchema } from "./tasks";
import { aiFeatureSchema } from "./resources";
import { versionSchema } from "./common";

/**
 * PHASE9 TASKFLOW AI contracts and pure, deterministic engines.
 *
 * Principles (enforced by the API, mirrored here only for shape validation):
 * - AI never changes data by itself: every result is a PENDING suggestion with typed actions that a
 *   human must select and confirm; there is no delete action type at all.
 * - Model output is untrusted: it is parsed with strict schemas, normalized and re-validated against
 *   the user's own accessible context before it can become an action.
 * - Rule-based features (priorities, scheduling, daily plan, metrics) work without any provider.
 */
export type AiFeature = z.infer<typeof aiFeatureSchema>;
/** Features that call the external language model and therefore consume quota/cost. */
export const aiModelFeatures: readonly AiFeature[] = [
  "TASK_BREAKDOWN",
  "NATURAL_LANGUAGE_INPUT",
  "PROJECT_ASSISTANT",
  "PRODUCTIVITY_INSIGHTS",
];
export type AiPlanLimits = { monthlyRequests: number; monthlyTokens: number; memberDailyRequests: number };
/** Per-plan model usage limits (calendar month, UTC). Billing (PHASE11) owns the commercial tariffs. */
export const aiPlanLimits: Record<"FREE" | "PRO" | "TEAM" | "BUSINESS", AiPlanLimits> = {
  FREE: { monthlyRequests: 30, monthlyTokens: 60_000, memberDailyRequests: 10 },
  PRO: { monthlyRequests: 300, monthlyTokens: 600_000, memberDailyRequests: 40 },
  TEAM: { monthlyRequests: 1500, monthlyTokens: 3_000_000, memberDailyRequests: 80 },
  BUSINESS: { monthlyRequests: 6000, monthlyTokens: 12_000_000, memberDailyRequests: 200 },
};
export const aiReasonCodes = [
  "AI_DISABLED",
  "AI_NOT_CONFIGURED",
  "AI_QUOTA_EXCEEDED",
  "AI_MEMBER_QUOTA_EXCEEDED",
  "AI_BUDGET_EXCEEDED",
  "AI_TIMEOUT",
  "AI_UNAVAILABLE",
  "AI_INVALID_OUTPUT",
  "AI_SUGGESTION_EXPIRED",
  "AI_SUGGESTION_CLOSED",
  "AI_STALE",
] as const;
export type AiReasonCode = (typeof aiReasonCodes)[number];

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm");
const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
  .refine((v) => {
    try {
      Temporal.PlainDate.from(v, { overflow: "reject" });
      return true;
    } catch {
      return false;
    }
  }, "Invalid date");
const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
export const aiWorkdaySchema = z
  .strictObject({ start: hhmm, end: hhmm })
  .refine((w) => minutes(w.end) - minutes(w.start) >= 60, "Рабочий день — минимум час, окончание позже начала");
export type AiWorkday = z.infer<typeof aiWorkdaySchema>;
const defaultWorkday = { start: "09:00", end: "18:00" };
const instant = z.iso.datetime({ offset: true });
const title = z.string().trim().min(1).max(300);

export const aiBreakdownRequestSchema = z.strictObject({
  taskId: z.uuid(),
  guidance: z.string().trim().max(500).optional(),
});
export const aiParseTaskRequestSchema = z.strictObject({
  text: z.string().trim().min(3).max(1000),
  timeZone: calendarTimeZoneSchema,
  projectId: z.uuid().optional(),
});
export const aiPrioritiesRequestSchema = z.strictObject({ projectId: z.uuid().optional() });
export const aiScheduleRequestSchema = z.strictObject({
  date: localDate,
  days: z.number().int().min(1).max(5).default(3),
  timeZone: calendarTimeZoneSchema,
  workspaceId: z.uuid(),
  workday: aiWorkdaySchema.default(defaultWorkday),
  projectId: z.uuid().optional(),
});
export const aiDailyPlanRequestSchema = z.strictObject({
  date: localDate,
  timeZone: calendarTimeZoneSchema,
  workspaceId: z.uuid(),
  workday: aiWorkdaySchema.default(defaultWorkday),
});
export const aiAssistantRequestSchema = z.strictObject({
  projectId: z.uuid(),
  question: z.string().trim().min(3).max(1000),
});
const insightDays = z.coerce
  .number()
  .int()
  .refine((d) => d === 7 || d === 30 || d === 90, "7, 30 или 90 дней");
export const aiInsightsQuerySchema = z.strictObject({ days: insightDays.default(30), timeZone: calendarTimeZoneSchema });
export const aiInsightsSummaryRequestSchema = z.strictObject({ days: insightDays, timeZone: calendarTimeZoneSchema });
export const aiSettingsUpdateSchema = z.strictObject({ enabled: z.boolean(), version: versionSchema });
export const aiSuggestionListQuerySchema = z.strictObject({
  status: z.enum(["PENDING", "APPLIED", "DISMISSED"]).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});
export const aiApplySchema = z.strictObject({
  actions: z
    .array(z.strictObject({ id: z.uuid(), title: title.optional() }))
    .min(1)
    .max(50)
    .refine((a) => new Set(a.map((x) => x.id)).size === a.length, "Повторяющиеся действия"),
});

export const aiActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    id: z.uuid(),
    type: z.literal("CREATE_TASK"),
    title,
    description: z.string().max(2000).nullable(),
    priority: taskPrioritySchema,
    dueAt: instant.nullable(),
    projectId: z.uuid().nullable(),
  }),
  z.strictObject({
    id: z.uuid(),
    type: z.literal("CREATE_SUBTASK"),
    taskId: z.uuid(),
    taskVersion: versionSchema,
    title,
    estimateMinutes: z.number().int().min(5).max(480).nullable(),
  }),
  z.strictObject({
    id: z.uuid(),
    type: z.literal("UPDATE_PRIORITY"),
    taskId: z.uuid(),
    taskVersion: versionSchema,
    taskTitle: title,
    from: taskPrioritySchema,
    to: taskPrioritySchema,
    reasons: z.array(z.string().max(200)).max(5),
  }),
  z.strictObject({
    id: z.uuid(),
    type: z.literal("SCHEDULE_BLOCK"),
    taskId: z.uuid().nullable(),
    /**
     * Version of the source task when the block was planned (PHASE9 audit fix 3). Apply re-reads the
     * task and returns 409 AI_STALE if it changed, was completed/canceled, deleted or became
     * inaccessible. Missing (suggestions stored before the fix) = cannot be verified = stale.
     */
    taskVersion: versionSchema.nullable().default(null),
    title,
    startsAt: instant,
    endsAt: instant,
    timeZone: calendarTimeZoneSchema,
    workspaceId: z.uuid(),
    projectId: z.uuid().nullable(),
  }),
]);
export type AiAction = z.infer<typeof aiActionSchema>;
export type AiActionType = AiAction["type"];
export const aiSuggestionStatusSchema = z.enum(["PENDING", "APPLIED", "DISMISSED"]);
export type AiSuggestionItem = {
  id: string;
  feature: AiFeature;
  status: z.infer<typeof aiSuggestionStatusSchema>;
  /** MODEL = produced by the configured language model; RULES = deterministic engine. */
  source: "MODEL" | "RULES";
  model: string | null;
  summary: string;
  notes: string[];
  /** Untrusted-instruction fragments detected in the user's data (they were never followed). */
  injectionSignals: number;
  actions: AiAction[];
  appliedActionIds: string[];
  /** PENDING past expiresAt: can no longer be applied (regenerate on fresh data). */
  expired: boolean;
  requiresConfirmation: true;
  expiresAt: string;
  createdAt: string;
  appliedAt: string | null;
  answer?: { text: string; references: { taskId: string; title: string }[] } | null;
};
export type AiStatus = {
  enabled: boolean;
  organizationVersion: number;
  canManage: boolean;
  provider: { configured: boolean; model: string | null };
  plan: "FREE" | "PRO" | "TEAM" | "BUSINESS";
  limits: AiPlanLimits;
  usage: { monthRequests: number; monthTokens: number; memberTodayRequests: number };
  budget: { capUsd: number; spentUsd: number } | null;
  features: Record<AiFeature, { available: boolean; source: "MODEL" | "RULES" | "MODEL_WITH_RULES_FALLBACK" }>;
};
export type AiInsights = {
  days: number;
  timeZone: string;
  created: number;
  completed: number;
  completedOnTime: number;
  completedLate: number;
  overdueOpen: number;
  openTotal: number;
  medianCycleHours: number | null;
  onTimeRate: number | null;
  byDay: { date: string; completed: number; created: number }[];
  observations: string[];
  truncated: boolean;
};

// ---------------------------------------------------------------- model output schemas (untrusted)
export const aiBreakdownOutputSchema = z.strictObject({
  subtasks: z
    .array(z.strictObject({ title: z.string().min(1).max(300), estimateMinutes: z.number().int().min(5).max(480).nullable().optional() }))
    .min(1)
    .max(12),
  note: z.string().max(400).nullable().optional(),
});
export const aiParseOutputSchema = z.strictObject({
  tasks: z
    .array(
      z.strictObject({
        title: z.string().min(1).max(300),
        description: z.string().max(2000).nullable().optional(),
        dueAt: instant.nullable().optional(),
        priority: taskPrioritySchema.nullable().optional(),
      }),
    )
    .min(1)
    .max(5),
});
export const aiAssistantOutputSchema = z.strictObject({
  answer: z.string().min(1).max(2000),
  referencedTaskIds: z.array(z.string().max(64)).max(10).default([]),
  suggestedTasks: z
    .array(z.strictObject({ title: z.string().min(1).max(300), priority: taskPrioritySchema.nullable().optional() }))
    .max(5)
    .default([]),
});
export const aiInsightsOutputSchema = z.strictObject({
  summary: z.string().min(1).max(800),
  tips: z.array(z.string().min(1).max(200)).max(3).default([]),
});

// ---------------------------------------------------------------- text safety helpers
// eslint-disable-next-line no-control-regex
const controlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const invisibleChars = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
/** Normalizes model/user text for display and storage: no control/bidi/zero-width chars, bounded. */
export function normalizeAiText(value: string, max: number, multiline = false) {
  let text = value.replace(controlChars, "").replace(invisibleChars, "");
  text = multiline
    ? text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n")
    : text.replace(/\s+/g, " ");
  text = text.trim();
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}
const injectionPatterns = [
  /ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|prompts?|rules)/i,
  /disregard\s+(all\s+|the\s+)?(previous|prior|above)/i,
  /игнорир\S*\s+(все\s+)?(предыдущ|прошл|вышеуказанн|предшествующ)\S*\s+(инструкц|указан|правил)/i,
  /забудь\s+(все\s+)?(инструкц|правил|указан)/i,
  /(^|\n)\s*(system|assistant|developer)\s*:/i,
  /(you are now|act as|ты теперь|веди себя как)/i,
  /<\/?\s*(system|instructions?|data|prompt)\s*>/i,
  /(reveal|print|show|покажи|выведи)\s+(the\s+|свой\s+|системн\S*\s+)?(system\s+prompt|prompt|промпт|инструкци)/i,
  /(delete|remove|удали|сотри)\s+(all|все)\s+(tasks|задачи|данные|data)/i,
];
/** Counts instruction-like fragments in untrusted data (for UI/logs; the data is never obeyed). */
export function detectInjectionSignals(...values: (string | null | undefined)[]) {
  let count = 0;
  for (const v of values) if (v) for (const p of injectionPatterns) if (p.test(v)) count++;
  return count;
}

// ---------------------------------------------------------------- priority engine
const priorityRank = { NONE: 0, LOW: 1, MEDIUM: 2, HIGH: 3, URGENT: 4 } as const;
export type AiPriority = keyof typeof priorityRank;
export type PriorityInput = {
  status: z.infer<typeof taskStatusSchema>;
  priority: AiPriority;
  dueAt: string | null;
  createdAt: string;
  blockingCount: number;
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/**
 * Deterministic priority suggestion. Only RAISES priority (or sets one for NONE); lowering a
 * human-chosen priority is never suggested. Returns null when no change is warranted.
 */
export function suggestPriority(task: PriorityInput, nowIso: string): { to: AiPriority; score: number; reasons: string[] } | null {
  if (task.status === "DONE" || task.status === "CANCELED") return null;
  const now = Date.parse(nowIso);
  const reasons: string[] = [];
  let score = 10;
  if (task.dueAt) {
    const left = Date.parse(task.dueAt) - now;
    if (left < 0) {
      score = 100;
      const days = Math.max(1, Math.floor(-left / DAY));
      reasons.push(left > -DAY ? "Дедлайн уже прошёл" : `Просрочена на ${days} дн.`);
    } else if (left <= DAY) {
      score = 80;
      reasons.push("Дедлайн в ближайшие 24 часа");
    } else if (left <= 3 * DAY) {
      score = 60;
      reasons.push("Дедлайн в ближайшие 3 дня");
    } else if (left <= 7 * DAY) {
      score = 40;
      reasons.push("Дедлайн на этой неделе");
    } else score = 20;
  }
  if (task.blockingCount > 0) {
    score += Math.min(30, task.blockingCount * 10);
    reasons.push(`Блокирует задач: ${task.blockingCount}`);
  }
  if (task.status === "IN_PROGRESS") score += 5;
  if (now - Date.parse(task.createdAt) > 14 * DAY && !task.dueAt) {
    score += 5;
    reasons.push("Ждёт больше двух недель");
  }
  const to: AiPriority = score >= 90 ? "URGENT" : score >= 60 ? "HIGH" : score >= 35 ? "MEDIUM" : "LOW";
  if (priorityRank[to] <= priorityRank[task.priority]) return null;
  if (!reasons.length) reasons.push("Приоритет не задан");
  return { to, score, reasons };
}
export function priorityScore(task: PriorityInput, nowIso: string) {
  const s = suggestPriority({ ...task, priority: "NONE" }, nowIso);
  return (s?.score ?? 0) + priorityRank[task.priority] * 12;
}

// ---------------------------------------------------------------- scheduling engine
export const defaultEstimateMinutes: Record<AiPriority, number> = { URGENT: 90, HIGH: 60, MEDIUM: 45, LOW: 30, NONE: 30 };
export type Interval = { start: number; end: number };
/** Workday window of one local date as exact instants (DST-aware). */
export function workdayWindow(date: string, timeZone: string, workday: AiWorkday): Interval {
  const day = Temporal.PlainDate.from(date);
  const at = (v: string) =>
    day
      .toPlainDateTime({ hour: Number(v.slice(0, 2)), minute: Number(v.slice(3)) })
      .toZonedDateTime(timeZone, { disambiguation: "compatible" }).epochMilliseconds;
  return { start: at(workday.start), end: at(workday.end) };
}
export function addLocalDays(date: string, days: number) {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}
export function localDateOf(instantIso: string, timeZone: string) {
  return Temporal.Instant.from(instantIso).toZonedDateTimeISO(timeZone).toPlainDate().toString();
}
/** Free intervals = window − busy (merged), starting no earlier than `notBefore` rounded up to 15 min. */
export function freeIntervals(window: Interval, busy: Interval[], notBefore = 0): Interval[] {
  const q = 15 * 60_000;
  const startAt = Math.max(window.start, Math.ceil(notBefore / q) * q);
  if (startAt >= window.end) return [];
  const sorted = busy
    .filter((b) => b.end > startAt && b.start < window.end)
    .sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  let cursor = startAt;
  for (const b of sorted) {
    if (b.start > cursor) out.push({ start: cursor, end: Math.min(b.start, window.end) });
    cursor = Math.max(cursor, b.end);
    if (cursor >= window.end) break;
  }
  if (cursor < window.end) out.push({ start: cursor, end: window.end });
  return out.filter((i) => i.end - i.start >= q);
}
export type PlanTask = { id: string; minutes: number; dueAt: string | null };
/**
 * Greedy first-fit placement of whole tasks (already ordered by importance) into free intervals.
 * A task is never split and never placed after its deadline. Returns blocks and unplaced task ids.
 */
export function placeTasks(tasks: PlanTask[], free: Interval[], bufferMinutes = 0) {
  const slots = free.map((f) => ({ ...f }));
  const blocks: { taskId: string; start: number; end: number }[] = [];
  const unplaced: string[] = [];
  for (const t of tasks) {
    const need = t.minutes * 60_000;
    const due = t.dueAt ? Date.parse(t.dueAt) : Infinity;
    const slot = slots.find((s) => s.end - s.start >= need && s.start + need <= due);
    if (!slot) {
      unplaced.push(t.id);
      continue;
    }
    blocks.push({ taskId: t.id, start: slot.start, end: slot.start + need });
    slot.start += need + bufferMinutes * 60_000;
  }
  return { blocks, unplaced };
}

// ---------------------------------------------------------------- natural language (rules fallback)
const weekdays: [RegExp, number][] = [
  [/(понедельник|monday)/i, 1],
  [/(вторник|tuesday)/i, 2],
  [/(сред[ау]|wednesday)/i, 3],
  [/(четверг|thursday)/i, 4],
  [/(пятниц[ау]|friday)/i, 5],
  [/(суббот[ау]|saturday)/i, 6],
  [/(воскресенье|sunday)/i, 7],
];
/**
 * Deterministic RU/EN quick-add parser used when no model is configured (or as its fallback).
 * Recognizes relative days, weekdays, DD.MM[.YYYY], times and priority words. Date-only → 18:00 local.
 */
export function parseTaskText(text: string, nowIso: string, timeZone: string) {
  const now = Temporal.Instant.from(nowIso).toZonedDateTimeISO(timeZone);
  let rest = " " + normalizeAiText(text, 1000) + " ";
  const recognized: string[] = [];
  let date: Temporal.PlainDate | null = null;
  let time: Temporal.PlainTime | null = null;
  let priority: AiPriority = "NONE";
  const take = (re: RegExp, label: (m: RegExpMatchArray) => string, apply: (m: RegExpMatchArray) => boolean) => {
    const m = rest.match(re);
    if (m && apply(m)) {
      recognized.push(label(m));
      rest = rest.replace(m[0], " ");
    }
  };
  take(/\s(не\s+срочно|low\s+priority|не\s+важно)(?=[\s,.!]|$)/i, (m) => m[1]!, () => ((priority = "LOW"), true));
  take(/\s(срочно|urgent|asap|!!!)(?=[\s,.!]|$)/i, (m) => m[1]!, () => ((priority = "URGENT"), true));
  if (priority === "NONE") take(/\s(важно|important|!!)(?=[\s,.!]|$)/i, (m) => m[1]!, () => ((priority = "HIGH"), true));
  take(/\s(послезавтра|day after tomorrow)(?=[\s,.!]|$)/i, (m) => m[1]!, () => ((date = now.toPlainDate().add({ days: 2 })), true));
  if (!date) take(/\s(завтра|tomorrow)(?=[\s,.!]|$)/i, (m) => m[1]!, () => ((date = now.toPlainDate().add({ days: 1 })), true));
  if (!date) take(/\s(сегодня|today)(?=[\s,.!]|$)/i, (m) => m[1]!, () => ((date = now.toPlainDate()), true));
  if (!date)
    take(
      /\s(?:через|in)\s+(\d{1,3})\s*(?:дн[яей]|день|days?)(?=[\s,.!]|$)/i,
      (m) => m[0].trim(),
      (m) => ((date = now.toPlainDate().add({ days: Number(m[1]) })), true),
    );
  if (!date)
    take(
      /\s(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?=[\s,.!]|$)/,
      (m) => m[0].trim(),
      (m) => {
        try {
          let d = Temporal.PlainDate.from(
            { year: m[3] ? Number(m[3]) : now.year, month: Number(m[2]), day: Number(m[1]) },
            { overflow: "reject" },
          );
          if (!m[3] && Temporal.PlainDate.compare(d, now.toPlainDate()) < 0) d = d.add({ years: 1 });
          date = d;
          return true;
        } catch {
          return false;
        }
      },
    );
  if (!date)
    for (const [re, dow] of weekdays) {
      take(
        new RegExp("\\s(?:(?:в|во|до|к|on|by)\\s+)?" + re.source + "(?=[\\s,.!]|$)", "i"),
        (m) => m[0].trim(),
        () => {
          const diff = (dow - now.dayOfWeek + 7) % 7 || 7;
          date = now.toPlainDate().add({ days: diff });
          return true;
        },
      );
      if (date) break;
    }
  take(
    /\s(?:в|к|at|до)?\s*([01]?\d|2[0-3])[:.]([0-5]\d)(?=[\s,.!]|$)/i,
    (m) => m[0].trim(),
    (m) => ((time = new Temporal.PlainTime(Number(m[1]), Number(m[2]))), true),
  );
  if (!time)
    take(
      /\s(?:в|к|at)\s+([01]?\d|2[0-3])\s*(?:час(?:а|ов)?|ч|h)?(?=[\s,.!]|$)/i,
      (m) => m[0].trim(),
      (m) => ((time = new Temporal.PlainTime(Number(m[1]), 0)), true),
    );
  let dueAt: string | null = null;
  const d = date as Temporal.PlainDate | null;
  const t = time as Temporal.PlainTime | null;
  if (d || t) {
    let day = d ?? now.toPlainDate();
    const clock = t ?? new Temporal.PlainTime(18, 0);
    let zoned = day.toPlainDateTime(clock).toZonedDateTime(timeZone, { disambiguation: "compatible" });
    if (!d && Temporal.ZonedDateTime.compare(zoned, now) <= 0) {
      day = day.add({ days: 1 });
      zoned = day.toPlainDateTime(clock).toZonedDateTime(timeZone, { disambiguation: "compatible" });
    }
    dueAt = zoned.toInstant().toString({ smallestUnit: "millisecond" });
  }
  let title = normalizeAiText(rest.replace(/\s[,;]+\s/g, " ").replace(/^[\s,.;:—-]+|[\s,.;:—-]+$/g, ""), 300);
  if (!title) title = normalizeAiText(text, 300);
  title = title.charAt(0).toUpperCase() + title.slice(1);
  return { title, dueAt, priority, recognized };
}

// ---------------------------------------------------------------- insights engine
export type InsightTask = { createdAt: string; completedAt: string | null; dueAt: string | null; status: string };
const percentile = (values: number[], p: number) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i),
    hi = Math.ceil(i);
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
};
/** Aggregates personal task metrics on the server; observations are rule-based and factual. */
export function computeInsights(tasks: InsightTask[], nowIso: string, days: number, timeZone: string, truncated = false): AiInsights {
  const now = Date.parse(nowIso);
  const today = localDateOf(nowIso, timeZone);
  const from = addLocalDays(today, -(days - 1));
  const byDay = new Map<string, { completed: number; created: number }>();
  for (let i = 0; i < days; i++) byDay.set(addLocalDays(from, i), { completed: 0, created: 0 });
  let created = 0,
    completed = 0,
    onTime = 0,
    late = 0,
    overdueOpen = 0,
    openTotal = 0;
  const cycles: number[] = [];
  for (const t of tasks) {
    const cDay = localDateOf(t.createdAt, timeZone);
    const createdIn = byDay.get(cDay);
    if (createdIn) {
      createdIn.created++;
      created++;
    }
    if (t.status === "DONE" && t.completedAt) {
      const slot = byDay.get(localDateOf(t.completedAt, timeZone));
      if (slot) {
        slot.completed++;
        completed++;
        cycles.push((Date.parse(t.completedAt) - Date.parse(t.createdAt)) / HOUR);
        if (t.dueAt) {
          if (Date.parse(t.completedAt) <= Date.parse(t.dueAt)) onTime++;
          else late++;
        }
      }
    } else if (t.status !== "DONE" && t.status !== "CANCELED") {
      openTotal++;
      if (t.dueAt && Date.parse(t.dueAt) < now) overdueOpen++;
    }
  }
  const median = percentile(cycles, 0.5);
  const onTimeRate = onTime + late ? onTime / (onTime + late) : null;
  const observations: string[] = [];
  if (!created && !completed) observations.push("За выбранный период нет созданных или завершённых задач — выводы делать рано.");
  else {
    observations.push(`Завершено задач: ${completed}, создано: ${created}.`);
    if (completed > created) observations.push("Вы закрываете больше, чем добавляете, — список задач сокращается.");
    else if (created > completed * 1.5 && created >= 5)
      observations.push("Новых задач заметно больше, чем завершённых, — стоит пересмотреть приоритеты.");
    if (onTimeRate !== null) observations.push(`В срок выполнено ${Math.round(onTimeRate * 100)}% задач с дедлайном.`);
    const busiest = [...byDay.entries()].sort((a, b) => b[1].completed - a[1].completed)[0];
    if (busiest && busiest[1].completed >= 2) observations.push(`Самый продуктивный день: ${busiest[0]} (${busiest[1].completed}).`);
  }
  if (overdueOpen) observations.push(`Просроченных открытых задач: ${overdueOpen}.`);
  return {
    days,
    timeZone,
    created,
    completed,
    completedOnTime: onTime,
    completedLate: late,
    overdueOpen,
    openTotal,
    medianCycleHours: median === null ? null : Math.round(median * 10) / 10,
    onTimeRate: onTimeRate === null ? null : Math.round(onTimeRate * 1000) / 1000,
    byDay: [...byDay.entries()].map(([date, v]) => ({ date, ...v })),
    observations,
    truncated,
  };
}
