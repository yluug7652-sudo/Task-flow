import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { calendarTimeZoneSchema } from "./calendar-engine";

/**
 * PHASE8 Notifications & Background Delivery contracts + pure, deterministic time helpers
 * (reminder fire time, quiet hours, retry backoff). The server stays the only source of
 * authorization truth; these schemas validate shape at both boundaries.
 */
export const notificationKinds = ["ASSIGNMENT", "COMMENT", "REMINDER", "INVITATION", "SYSTEM"] as const;
export const notificationKindSchema = z.enum(notificationKinds);
export type NotificationKindName = (typeof notificationKinds)[number];
/** Security-relevant team notices (role/access changes) always stay visible in-app. */
export const mandatoryInAppKinds: readonly NotificationKindName[] = ["SYSTEM"];
export const taskReminderLeadOptions = [15, 30, 60, 120, 1440] as const;
export const eventReminderLeadOptions = [5, 10, 15, 30, 60, 1440] as const;
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm");
const channel = z.strictObject({ inApp: z.boolean(), email: z.boolean() });
export const notificationPreferencesSchema = z.strictObject({
  inAppEnabled: z.boolean(),
  emailEnabled: z.boolean(),
  timeZone: calendarTimeZoneSchema,
  categories: z.strictObject({
    ASSIGNMENT: channel,
    COMMENT: channel,
    REMINDER: channel,
    INVITATION: channel,
    SYSTEM: channel,
  }),
  reminders: z.strictObject({
    enabled: z.boolean(),
    taskLeadMinutes: z.number().int().refine((v) => (taskReminderLeadOptions as readonly number[]).includes(v)),
    eventLeadMinutes: z.number().int().refine((v) => (eventReminderLeadOptions as readonly number[]).includes(v)),
  }),
  quietHours: z.strictObject({ enabled: z.boolean(), start: hhmm, end: hhmm }),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
/** Stored part (UserSettings.preferences.notifications); master switches/timeZone live in columns. */
export type StoredNotificationPreferences = Omit<NotificationPreferences, "inAppEnabled" | "emailEnabled" | "timeZone">;
export const defaultNotificationPreferences: StoredNotificationPreferences = {
  categories: {
    ASSIGNMENT: { inApp: true, email: false },
    COMMENT: { inApp: true, email: false },
    REMINDER: { inApp: true, email: false },
    INVITATION: { inApp: true, email: false },
    SYSTEM: { inApp: true, email: false },
  },
  reminders: { enabled: true, taskLeadMinutes: 60, eventLeadMinutes: 15 },
  quietHours: { enabled: false, start: "22:00", end: "08:00" },
};
const storedSchema = notificationPreferencesSchema.omit({ inAppEnabled: true, emailEnabled: true, timeZone: true });
/** Tolerant read of persisted JSON: anything invalid falls back to safe defaults (never throws). */
export function resolveNotificationPreferences(settings: {
  timeZone?: string | null;
  emailNotifications?: boolean | null;
  inAppNotifications?: boolean | null;
  preferences?: unknown;
} | null): NotificationPreferences {
  const raw = (settings?.preferences as { notifications?: unknown } | null | undefined)?.notifications;
  const parsed = storedSchema.safeParse(raw);
  const stored = parsed.success ? parsed.data : defaultNotificationPreferences;
  const zone = calendarTimeZoneSchema.safeParse(settings?.timeZone ?? "UTC");
  const result: NotificationPreferences = {
    inAppEnabled: settings?.inAppNotifications ?? true,
    emailEnabled: settings?.emailNotifications ?? true,
    timeZone: zone.success ? zone.data : "UTC",
    ...stored,
  };
  for (const kind of mandatoryInAppKinds) result.categories[kind] = { ...result.categories[kind], inApp: true };
  return result;
}
/** Channels decided at creation time; SYSTEM in-app is mandatory even with the in-app master off. */
export function notificationChannels(p: NotificationPreferences, kind: NotificationKindName) {
  const c = p.categories[kind];
  return {
    inApp: mandatoryInAppKinds.includes(kind) ? true : p.inAppEnabled && c.inApp,
    email: p.emailEnabled && c.email,
  };
}

export const notificationFilterSchema = z.enum(["all", "unread", "archived"]);
export const notificationListQuerySchema = z.strictObject({
  filter: notificationFilterSchema.default("all"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(2048).optional(),
});
export const notificationReadAllSchema = z.strictObject({
  before: z.iso.datetime().optional(),
});
export type NotificationItem = {
  id: string;
  kind: NotificationKindName;
  title: string;
  link: string | null;
  readAt: string | null;
  archivedAt: string | null;
  createdAt: string;
};
/** Only internal app paths are ever rendered as links (no javascript:, //host, absolute URLs). */
export function safeNotificationLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 300) return null;
  return /^\/(tasks|projects|calendar|workspace|invitations|notifications)(\/[A-Za-z0-9-]*)*(\?[A-Za-z0-9=&-]*)?$/.test(value)
    ? value
    : null;
}

// ---------- Pure time helpers (unit-tested for DST / time zones) ----------
const MINUTE = 60_000;
function localDate(instantMs: number, timeZone: string) {
  return Temporal.Instant.fromEpochMilliseconds(instantMs).toZonedDateTimeISO(timeZone).toPlainDate();
}
/**
 * Reminder instant for one occurrence.
 * - Timed items: start − lead (exact elapsed minutes; DST does not shift the absolute instant).
 * - All-day items: 09:00 wall clock in the RECIPIENT's zone on the item's calendar date (in the
 *   item's own zone), minus whole days of lead (lead ≥ 1440 → previous day(s) at 09:00).
 *   Non-existent 09:00 (DST gap) resolves "compatible" (moves forward).
 */
export function reminderFireAt(input: {
  startsAt: string;
  allDay: boolean;
  itemTimeZone: string;
  recipientTimeZone: string;
  leadMinutes: number;
}): string {
  const start = Date.parse(input.startsAt);
  if (!Number.isFinite(start)) throw new RangeError("Invalid start");
  if (!input.allDay) return new Date(start - input.leadMinutes * MINUTE).toISOString();
  const days = Math.floor(input.leadMinutes / 1440);
  const date = localDate(start, input.itemTimeZone).subtract({ days });
  return new Date(
    date
      .toPlainDateTime({ hour: 9, minute: 0 })
      .toZonedDateTime(input.recipientTimeZone, { disambiguation: "compatible" })
      .epochMilliseconds,
  ).toISOString();
}
const minutesOf = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
/**
 * If `now` lies inside the recipient's quiet hours, returns the instant they end (next local
 * `end` wall clock, DST-aware); otherwise null. Windows may wrap midnight (22:00–08:00).
 * start === end means "no quiet window".
 */
export function quietHoursEnd(
  nowIso: string,
  timeZone: string,
  quiet: { enabled: boolean; start: string; end: string },
): string | null {
  if (!quiet.enabled || quiet.start === quiet.end) return null;
  const now = Temporal.Instant.from(nowIso).toZonedDateTimeISO(timeZone);
  const minute = now.hour * 60 + now.minute;
  const s = minutesOf(quiet.start), e = minutesOf(quiet.end);
  const inside = s < e ? minute >= s && minute < e : minute >= s || minute < e;
  if (!inside) return null;
  let day = now.toPlainDate();
  if (!(s < e) && minute >= s) day = day.add({ days: 1 });
  const end = day
    .toPlainDateTime({ hour: Math.floor(e / 60), minute: e % 60 })
    .toZonedDateTime(timeZone, { disambiguation: "compatible" });
  return new Date(end.epochMilliseconds).toISOString();
}
/** Exponential backoff with full cap; attempt is 1-based (delay before attempt+1). */
export function retryDelayMs(attempt: number, baseMs: number, maxMs: number): number {
  if (!Number.isInteger(attempt) || attempt < 1) throw new RangeError("attempt must be >= 1");
  return Math.min(maxMs, baseMs * 2 ** (attempt - 1));
}
/** Human reminder time in the recipient's zone (Russian locale), e.g. "3 декабря, 14:00 (Europe/Berlin)". */
export function formatReminderTime(iso: string, timeZone: string, allDay: boolean) {
  const options: Intl.DateTimeFormatOptions = allDay
    ? { day: "numeric", month: "long", timeZone }
    : { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone };
  return new Intl.DateTimeFormat("ru-RU", options).format(new Date(iso)) + (allDay ? "" : ` (${timeZone})`);
}
