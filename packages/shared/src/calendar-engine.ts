import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { versionSchema } from "./common";

const DAY_MS = 86_400_000;
const MAX_WINDOW_MS = 62 * DAY_MS;
const MAX_OUTPUT = 10_000;
const MAX_ITERATIONS = 100_000;
const title = z.string().trim().min(1).max(300);
// The wire/storage interface has millisecond precision and requires UTC (Z),
// not a browser-dependent local timestamp or a numeric offset.
const utc = z.iso
  .datetime({ precision: undefined })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  .refine((value) => {
    try {
      Temporal.Instant.from(value);
      return true;
    } catch {
      return false;
    }
  }, "Invalid UTC instant");

export const calendarTimeZoneSchema = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    // Temporal also accepts fixed offsets, which are intentionally not IANA zones.
    if (/^[+-]/.test(value) || value.trim() !== value) return false;
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Expected an IANA time zone");

export const calendarRecurrenceSchema = z
  .strictObject({
    frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]),
    interval: z.number().int().min(1).max(52),
    byWeekday: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
    count: z.number().int().min(1).max(1000).optional(),
    until: utc.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.count !== undefined && value.until !== undefined)
      ctx.addIssue({ code: "custom", message: "Use count or until, not both" });
    if (value.byWeekday !== undefined) {
      if (value.frequency !== "WEEKLY")
        ctx.addIssue({
          code: "custom",
          path: ["byWeekday"],
          message: "Only WEEKLY supports byWeekday",
        });
      if (new Set(value.byWeekday).size !== value.byWeekday.length)
        ctx.addIssue({
          code: "custom",
          path: ["byWeekday"],
          message: "Weekdays must be unique",
        });
    }
  });
export type CalendarRecurrence = z.infer<typeof calendarRecurrenceSchema>;

function local(iso: string, timeZone: string) {
  return Temporal.Instant.from(iso)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime();
}

function validateSchedule(
  value: {
    startsAt?: string;
    endsAt?: string;
    timeZone?: string;
    allDay?: boolean;
  },
  ctx: z.RefinementCtx,
) {
  if (
    value.startsAt !== undefined &&
    value.endsAt !== undefined &&
    Date.parse(value.endsAt) <= Date.parse(value.startsAt)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["endsAt"],
      message: "End must be after start",
    });
  }
  if (
    value.allDay &&
    value.timeZone &&
    calendarTimeZoneSchema.safeParse(value.timeZone).success
  ) {
    for (const key of ["startsAt", "endsAt"] as const) {
      const instant = value[key];
      if (!instant || !utc.safeParse(instant).success) continue;
      const wall = local(instant, value.timeZone);
      if (wall.hour || wall.minute || wall.second || wall.millisecond)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "All-day boundaries must be local midnight (end exclusive)",
        });
    }
  }
}

export const calendarEventCreateSchema = z
  .strictObject({
    workspaceId: z.uuid(),
    projectId: z.uuid().nullable().optional(),
    title,
    description: z.string().max(8000).optional(),
    startsAt: utc,
    endsAt: utc,
    timeZone: calendarTimeZoneSchema,
    allDay: z.boolean().optional(),
    recurrence: calendarRecurrenceSchema.nullable().optional(),
  })
  .superRefine(validateSchedule);

const scopeFields = {
  version: versionSchema,
  scope: z.enum(["SERIES", "OCCURRENCE"]),
  occurrenceStartAt: utc.optional(),
};
function validateScope(
  value: { scope: "SERIES" | "OCCURRENCE"; occurrenceStartAt?: string },
  ctx: z.RefinementCtx,
) {
  if (value.scope === "OCCURRENCE" && !value.occurrenceStartAt)
    ctx.addIssue({
      code: "custom",
      path: ["occurrenceStartAt"],
      message: "Occurrence scope requires its original start",
    });
  if (value.scope === "SERIES" && value.occurrenceStartAt !== undefined)
    ctx.addIssue({
      code: "custom",
      path: ["occurrenceStartAt"],
      message: "Series scope must not target one occurrence",
    });
}

export const calendarItemUpdateSchema = z
  .strictObject({
    ...scopeFields,
    title: title.optional(),
    description: z.string().max(8000).optional(),
    startsAt: utc.optional(),
    endsAt: utc.optional(),
    timeZone: calendarTimeZoneSchema.optional(),
    allDay: z.boolean().optional(),
    recurrence: calendarRecurrenceSchema.nullable().optional(),
    status: z.enum(["TODO", "DONE", "CANCELED"]).optional(),
  })
  .superRefine((value, ctx) => {
    validateScope(value, ctx);
    validateSchedule(value, ctx);
    if (value.scope === "OCCURRENCE") {
      for (const key of ["recurrence", "timeZone"] as const)
        if (Object.prototype.hasOwnProperty.call(value, key))
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "Occurrence edits cannot change the series rule or zone",
          });
    }
    if (
      !Object.keys(value).some(
        (key) =>
          !["version", "scope", "occurrenceStartAt"].includes(key) &&
          value[key as keyof typeof value] !== undefined,
      )
    )
      ctx.addIssue({ code: "custom", message: "Specify a change" });
  });

export const calendarItemDeleteSchema = z
  .strictObject(scopeFields)
  .superRefine(validateScope);
export const calendarRangeSchema = z
  .strictObject({
    from: utc,
    to: utc,
    timeZone: calendarTimeZoneSchema,
    limit: z.coerce.number().int().min(1).max(200).default(100),
    cursor: z.string().min(1).max(2048).optional(),
    projectId: z.uuid().optional(),
  })
  .superRefine((value, ctx) => {
    const duration = Date.parse(value.to) - Date.parse(value.from);
    if (!(duration > 0 && duration <= MAX_WINDOW_MS))
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "Range must be positive and at most 62 days",
      });
  });

/**
 * Compatible DST disambiguation: gaps move forward by the gap length, and
 * overlaps choose the earlier instant. Supports non-hour and skipped-day changes.
 * Input has no offset/zone/calendar annotation; invalid calendar dates are rejected.
 */
export function calendarLocalToUtc(value: string, timeZone: string): string {
  calendarTimeZoneSchema.parse(timeZone);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value))
    throw new RangeError("Expected YYYY-MM-DDTHH:mm[:ss]");
  return Temporal.PlainDateTime.from(value, { overflow: "reject" })
    .toZonedDateTime(timeZone, { disambiguation: "compatible" })
    .toInstant()
    .toString({ fractionalSecondDigits: 3 });
}

export function calendarUtcToLocal(iso: string, timeZone: string): string {
  utc.parse(iso);
  calendarTimeZoneSchema.parse(timeZone);
  return local(iso, timeZone).toString({
    smallestUnit: "minute",
    roundingMode: "trunc",
  });
}

/** Persist canonical strict JSON, not an arbitrary RRULE string/BYSETPOS. */
export function calendarRecurrenceToString(input: CalendarRecurrence): string {
  const rule = calendarRecurrenceSchema.parse(input);
  return JSON.stringify({
    frequency: rule.frequency,
    interval: rule.interval,
    ...(rule.byWeekday
      ? { byWeekday: [...rule.byWeekday].sort((a, b) => a - b) }
      : {}),
    ...(rule.count !== undefined ? { count: rule.count } : {}),
    ...(rule.until !== undefined
      ? { until: new Date(rule.until).toISOString() }
      : {}),
  });
}

export function calendarRecurrenceFromString(
  value: string,
): CalendarRecurrence {
  if (typeof value !== "string" || value.length > 2048)
    throw new RangeError("Recurrence JSON exceeds 2048 characters");
  return calendarRecurrenceSchema.parse(JSON.parse(value));
}

export type CalendarItem = {
  id: string;
  source: "EVENT" | "TASK";
  occurrenceId: string;
  originalStartAt: string;
  startsAt: string;
  endsAt: string;
  title: string;
  description: string | null;
  timeZone: string;
  allDay: boolean;
  projectId: string | null;
  workspaceId: string | null;
  version: number;
  editable: boolean;
  recurrence: CalendarRecurrence | null;
  isException: boolean;
  status?: string;
};

type Occurrence = { startsAt: string; endsAt: string; originalStartAt: string };
type ExpansionInput = {
  startsAt: string;
  endsAt: string;
  timeZone: string;
  recurrence: CalendarRecurrence | null;
  from: string;
  to: string;
  max?: number;
};

/**
 * Bounded RRULE-like subset. DTSTART is always the first occurrence (and counts
 * toward count); weekly periods are ISO Monday-based, byWeekday defaults to the
 * anchor weekday. until is inclusive. Invalid month/year dates are skipped, not
 * clamped. The anchor wall clock (including seconds/ms) is retained through DST;
 * end = start + original elapsed milliseconds, not a local end-wall-clock.
 *
 * Results overlap [from,to); zero-duration deadlines use from <= start < to.
 * max is an output safety cap, NOT pagination: exceeding it throws, never drops.
 * Uncounted old series seek to the window; counted rules count from DTSTART.
 * Hard caps: 62-day query, 10000 output, 100000 candidate periods. Invalid
 * input throws ZodError/RangeError; bounds fail explicitly with RangeError.
 */
export function expandCalendarRecurrence(input: ExpansionInput): Occurrence[] {
  const { startsAt, endsAt, timeZone, from, to } = input;
  utc.parse(startsAt);
  utc.parse(endsAt);
  calendarRangeSchema.parse({ from, to, timeZone });
  const rule =
    input.recurrence === null
      ? null
      : calendarRecurrenceSchema.parse(input.recurrence);
  const max = input.max ?? 1000;
  if (!Number.isInteger(max) || max < 1 || max > MAX_OUTPUT)
    throw new RangeError(`max must be an integer in 1..${MAX_OUTPUT}`);
  const startMs = Date.parse(startsAt);
  const duration = Date.parse(endsAt) - startMs;
  if (duration < 0) throw new RangeError("End must not precede start");
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  const untilMs = rule?.until === undefined ? Infinity : Date.parse(rule.until);
  const result: Occurrence[] = [];
  const seen = new Set<number>();
  let count = 0;
  const emit = (ms: number) => {
    if (seen.has(ms) || ms < startMs) return;
    seen.add(ms);
    count++;
    if (ms > untilMs) return;
    const end = ms + duration;
    if (ms < toMs && (duration === 0 ? ms >= fromMs : end > fromMs)) {
      if (result.length >= max)
        throw new RangeError(
          "Calendar output limit exceeded; narrow the range",
        );
      const stamp = new Date(ms).toISOString();
      result.push({
        startsAt: stamp,
        endsAt: new Date(end).toISOString(),
        originalStartAt: stamp,
      });
    }
  };
  emit(startMs);
  if (!rule || rule.count === 1 || startMs >= toMs || untilMs <= startMs)
    return result;

  const anchor = local(startsAt, timeZone);
  const anchorDate = anchor.toPlainDate();
  const anchorTime = anchor.toPlainTime();
  const weekStart = anchorDate.subtract({ days: anchor.dayOfWeek - 1 });
  const weekdays = [...(rule.byWeekday ?? [anchor.dayOfWeek])].sort(
    (a, b) => a - b,
  );
  let period = 0;
  if (rule.count === undefined) {
    // Include long-running events that start before the window. Two periods
    // of margin cover local/UTC boundary changes, including historical date skips.
    const earliest = Temporal.Instant.fromEpochMilliseconds(fromMs - duration)
      .toZonedDateTimeISO(timeZone)
      .toPlainDate();
    let distance: number;
    switch (rule.frequency) {
      case "DAILY":
        distance = anchorDate.until(earliest, { largestUnit: "day" }).days;
        break;
      case "WEEKLY":
        distance = Math.floor(
          weekStart.until(earliest, { largestUnit: "day" }).days / 7,
        );
        break;
      case "MONTHLY":
        distance =
          (earliest.year - anchor.year) * 12 + earliest.month - anchor.month;
        break;
      case "YEARLY":
        distance = earliest.year - anchor.year;
        break;
    }
    period = Math.max(0, Math.floor(distance / rule.interval) - 2);
  }

  for (
    let iterations = 0;
    iterations < MAX_ITERATIONS;
    iterations++, period++
  ) {
    if (rule.count !== undefined && count >= rule.count) return result;
    const step = period * rule.interval;
    let dates: Temporal.PlainDate[];
    let periodStart: Temporal.PlainDate;
    switch (rule.frequency) {
      case "DAILY": {
        periodStart = anchorDate.add({ days: step });
        dates = [periodStart];
        break;
      }
      case "WEEKLY": {
        periodStart = weekStart.add({ weeks: step });
        dates = weekdays.map((day) => periodStart.add({ days: day - 1 }));
        break;
      }
      case "MONTHLY": {
        periodStart = anchorDate.with({ day: 1 }).add({ months: step });
        dates =
          anchor.day <= periodStart.daysInMonth
            ? [periodStart.with({ day: anchor.day })]
            : [];
        break;
      }
      case "YEARLY": {
        periodStart = anchorDate
          .with({ month: 1, day: 1 })
          .add({ years: step });
        const month = periodStart.with({ month: anchor.month });
        dates =
          anchor.day <= month.daysInMonth
            ? [month.with({ day: anchor.day })]
            : [];
        break;
      }
    }
    // Local midnight at the start of a period is a lower bound for all its
    // candidates; don't stop on an invalid/skipped month or a missing weekday.
    const lower = periodStart.toZonedDateTime(timeZone).epochMilliseconds;
    if (lower >= toMs || lower > untilMs) return result;
    for (const date of dates) {
      if (rule.count !== undefined && count >= rule.count) return result;
      const ms = date
        .toPlainDateTime(anchorTime)
        .toZonedDateTime(timeZone, {
          disambiguation: "compatible",
        }).epochMilliseconds;
      if (ms >= toMs || ms > untilMs) continue;
      emit(ms);
    }
  }
  throw new RangeError("Calendar iteration limit exceeded; narrow the range");
}
