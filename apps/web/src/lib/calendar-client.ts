import {
  calendarLocalToUtc,
  calendarUtcToLocal,
  type CalendarItem,
  type CalendarRecurrence,
} from "@taskflow/shared";
export type { CalendarItem, CalendarRecurrence };
export type CalendarView = "day" | "week" | "month" | "agenda";
export type CalendarPage = {
  data: CalendarItem[];
  pageInfo: { hasMore: boolean; nextCursor: string | null };
};
export const calendarPath = (org: string) =>
  `/organizations/${encodeURIComponent(org)}/calendar`;
export async function calendarRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    const r = await fetch("/api/auth/csrf", { cache: "no-store" });
    if (!r.ok) throw new Error("Не удалось проверить сессию");
    headers["X-CSRF-Token"] = (await r.json()).token;
    headers["Content-Type"] = "application/json";
  }
  const r = await fetch("/api" + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await r.json();
  if (!r.ok)
    throw new Error(
      r.status === 429
        ? "Слишком много запросов. Подождите минуту."
        : (data.error?.message ??
            data.message ??
            "Календарь временно недоступен"),
    );
  return data as T;
}
export function addCalendarDays(day: string, n: number) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function calendarDays(anchor: string, view: CalendarView): string[] {
  if (view === "day") return [anchor];
  if (view === "week") {
    const d = new Date(anchor + "T12:00Z");
    const first = addCalendarDays(anchor, -((d.getUTCDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => addCalendarDays(first, i));
  }
  if (view === "agenda")
    return Array.from({ length: 30 }, (_, i) => addCalendarDays(anchor, i));
  const first = anchor.slice(0, 7) + "-01";
  const d = new Date(first + "T12:00Z");
  const start = addCalendarDays(first, -((d.getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addCalendarDays(start, i));
}
export function calendarWindow(days: string[], tz: string) {
  return {
    from: calendarLocalToUtc(days[0] + "T00:00", tz),
    to: calendarLocalToUtc(addCalendarDays(days.at(-1)!, 1) + "T00:00", tz),
  };
}
export function calendarShift(
  iso: string,
  tz: string,
  days: number,
  hours = 0,
) {
  const local = calendarUtcToLocal(iso, tz);
  const d = new Date(local + ":00Z");
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(d.getUTCHours() + hours);
  return calendarLocalToUtc(d.toISOString().slice(0, 16), tz);
}
export function calendarItemDay(item: CalendarItem, tz: string) {
  return calendarUtcToLocal(item.startsAt, tz).slice(0, 10);
}
export function calendarItemsOnDay(
  items: CalendarItem[],
  day: string,
  tz: string,
) {
  const { from, to } = calendarWindow([day], tz);
  return items.filter(
    (i) => i.startsAt < to && (i.endsAt > from || i.startsAt >= from),
  );
}
export function calendarMove(
  item: CalendarItem,
  tz: string,
  day: string,
  hour?: number,
) {
  if (item.allDay) {
    const zone = item.timeZone,
      startDay = calendarUtcToLocal(item.startsAt, zone).slice(0, 10),
      endDay = calendarUtcToLocal(item.endsAt, zone).slice(0, 10),
      span = Math.round(
        (Date.parse(endDay + "T12:00Z") - Date.parse(startDay + "T12:00Z")) /
          86400000,
      );
    return {
      ...item,
      startsAt: calendarLocalToUtc(day + "T00:00", zone),
      endsAt: calendarLocalToUtc(addCalendarDays(day, span) + "T00:00", zone),
    };
  }
  const local = calendarUtcToLocal(item.startsAt, tz);
  const startsAt = calendarLocalToUtc(
    day +
      "T" +
      (hour === undefined
        ? local.slice(11, 16)
        : String(hour).padStart(2, "0") + ":" + local.slice(14, 16)),
    tz,
  );
  return {
    ...item,
    startsAt,
    endsAt: new Date(
      Date.parse(startsAt) +
        Date.parse(item.endsAt) -
        Date.parse(item.startsAt),
    ).toISOString(),
  };
}
