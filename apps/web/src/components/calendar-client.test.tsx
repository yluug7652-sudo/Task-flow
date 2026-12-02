import { describe, it, expect } from "vitest";
import {
  addCalendarDays,
  calendarDays,
  calendarWindow,
  calendarShift,
  calendarMove,
  calendarItemsOnDay,
  type CalendarItem,
} from "@/lib/calendar-client";
const item: CalendarItem = {
  id: "a",
  source: "EVENT",
  occurrenceId: "a@2027-03-27",
  originalStartAt: "2027-03-27T09:00:00.000Z",
  startsAt: "2027-03-27T09:00:00.000Z",
  endsAt: "2027-03-27T10:00:00.000Z",
  title: "Встреча",
  description: null,
  timeZone: "Europe/Berlin",
  allDay: false,
  projectId: null,
  workspaceId: null,
  version: 1,
  editable: true,
  recurrence: null,
  isException: false,
};
describe("Calendar view and movement geometry", () => {
  it("month has 42 unique Monday-aligned real dates, including leap day", () => {
    const d = calendarDays("2028-02-15", "month");
    expect(d).toHaveLength(42);
    expect(new Set(d).size).toBe(42);
    expect(new Date(d[0] + "T12:00Z").getUTCDay()).toBe(1);
    expect(d).toContain("2028-02-29");
  });
  it("week starts Monday across year boundary", () => {
    expect(calendarDays("2027-01-01", "week")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
  });
  it("day and agenda have bounded distinct date windows", () => {
    expect(calendarDays("2027-12-31", "day")).toEqual(["2027-12-31"]);
    expect(calendarDays("2027-12-31", "agenda")).toHaveLength(30);
    expect(addCalendarDays("2028-02-28", 2)).toBe("2028-03-01");
  });
  it("local day range is23 hours at spring DST,25 at autumn", () => {
    const a = calendarWindow(["2027-03-28"], "Europe/Berlin"),
      b = calendarWindow(["2027-10-31"], "Europe/Berlin");
    expect((Date.parse(a.to) - Date.parse(a.from)) / 3600000).toBe(23);
    expect((Date.parse(b.to) - Date.parse(b.from)) / 3600000).toBe(25);
  });
  it("keyboard daily shift preserves wall time through DST", () => {
    expect(calendarShift(item.startsAt, "Europe/Berlin", 1)).toBe(
      "2027-03-28T08:00:00.000Z",
    );
  });
  it("precise move preserves actual timed duration without mutating source", () => {
    const moved = calendarMove(item, "Europe/Berlin", "2027-03-28", 14);
    expect(moved.startsAt).toBe("2027-03-28T12:00:00.000Z");
    expect(Date.parse(moved.endsAt) - Date.parse(moved.startsAt)).toBe(3600000);
    expect(item.startsAt).toBe("2027-03-27T09:00:00.000Z");
  });
  it("all-day move preserves local calendar span, not24h across DST", () => {
    const all = {
      ...item,
      allDay: true,
      startsAt: "2027-03-26T23:00:00.000Z",
      endsAt: "2027-03-27T23:00:00.000Z",
    };
    const moved = calendarMove(all, "Europe/Berlin", "2027-03-28");
    expect(moved.startsAt).toBe("2027-03-27T23:00:00.000Z");
    expect(moved.endsAt).toBe("2027-03-28T22:00:00.000Z");
  });
  it("overlapping multi-day events repeat on each actual day, exclusive end excluded", () => {
    const multi = {
      ...item,
      startsAt: "2027-03-27T23:00:00.000Z",
      endsAt: "2027-03-29T22:00:00.000Z",
    };
    expect(
      calendarItemsOnDay([multi], "2027-03-28", "Europe/Berlin"),
    ).toHaveLength(1);
    expect(
      calendarItemsOnDay([multi], "2027-03-29", "Europe/Berlin"),
    ).toHaveLength(1);
    expect(
      calendarItemsOnDay([multi], "2027-03-30", "Europe/Berlin"),
    ).toHaveLength(0);
  });
});
