const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const S = require("../dist");

const day = 86400000;
const date = (value) => new Date(value).toISOString();
const create = (overrides = {}) => ({
  workspaceId: randomUUID(),
  title: "  Calendar event  ",
  startsAt: "2026-03-08T06:30:00.000Z",
  endsAt: "2026-03-08T07:30:00.000Z",
  timeZone: "America/New_York",
  ...overrides,
});
const expand = (overrides = {}) =>
  S.expandCalendarRecurrence({
    startsAt: "2026-03-07T14:00:00.000Z",
    endsAt: "2026-03-07T15:00:00.000Z",
    timeZone: "America/New_York",
    recurrence: { frequency: "DAILY", interval: 1 },
    from: "2026-03-07T00:00:00.000Z",
    to: "2026-03-12T00:00:00.000Z",
    ...overrides,
  });

test("calendar zones accept IANA zones and reject bad zones/fixed offsets", () => {
  for (const zone of [
    "UTC",
    "America/New_York",
    "Australia/Lord_Howe",
    "Pacific/Apia",
    "Asia/Kathmandu",
  ])
    assert.equal(S.calendarTimeZoneSchema.safeParse(zone).success, true, zone);
  for (const zone of [
    "",
    "Not/A_Zone",
    "+02:00",
    "-0500",
    " America/New_York",
    "UTC ",
  ])
    assert.equal(S.calendarTimeZoneSchema.safeParse(zone).success, false, zone);
});

test("calendar recurrence contracts are strict and bounded", () => {
  const valid = {
    frequency: "WEEKLY",
    interval: 2,
    byWeekday: [1, 3, 7],
    count: 1000,
  };
  assert.deepEqual(S.calendarRecurrenceSchema.parse(valid), valid);
  for (const bad of [
    { ...valid, count: 1001 },
    { ...valid, count: 0 },
    { ...valid, count: 1.5 },
    { ...valid, until: "2027-01-01T00:00:00Z" },
    { ...valid, interval: 0 },
    { ...valid, interval: 53 },
    { ...valid, interval: "1" },
    { ...valid, byWeekday: [0] },
    { ...valid, byWeekday: [8] },
    { ...valid, byWeekday: [1, 1] },
    { ...valid, byWeekday: [] },
    { ...valid, frequency: "DAILY" },
    { ...valid, frequency: "HOURLY" },
    { ...valid, BYSETPOS: 2 },
    { frequency: "DAILY" },
  ])
    assert.equal(
      S.calendarRecurrenceSchema.safeParse(bad).success,
      false,
      JSON.stringify(bad),
    );
});

test("event create rejects overposting, malformed UTC, invalid dates, lengths and ranges", () => {
  assert.equal(
    S.calendarEventCreateSchema.parse(create()).title,
    "Calendar event",
  );
  for (const value of [
    create({ organizationId: randomUUID() }),
    create({ createdById: randomUUID() }),
    create({ workspaceId: "not-uuid" }),
    create({ projectId: "bad" }),
    create({ title: " " }),
    create({ title: "x".repeat(301) }),
    create({ description: "x".repeat(8001) }),
    create({ description: null }),
    create({ startsAt: "2026-03-08T06:30:00+00:00" }),
    create({ startsAt: "2026-03-08T06:30" }),
    create({ startsAt: "2026-02-30T06:30:00Z" }),
    create({ startsAt: "2026-03-08T06:30:00.0001Z" }),
    create({ endsAt: "2026-03-08T06:30:00.000Z" }),
    create({ endsAt: "2026-03-07T06:30:00.000Z" }),
    create({ timeZone: "+02:00" }),
  ])
    assert.equal(
      S.calendarEventCreateSchema.safeParse(value).success,
      false,
      JSON.stringify(value),
    );
});

test("all-day events require local midnight; exclusive end may be 23 or 25 elapsed hours", () => {
  for (const [startsAt, endsAt] of [
    ["2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z"],
    ["2026-11-01T04:00:00Z", "2026-11-02T05:00:00Z"],
  ])
    assert.equal(
      S.calendarEventCreateSchema.safeParse(
        create({ startsAt, endsAt, allDay: true }),
      ).success,
      true,
    );
  assert.equal(
    S.calendarEventCreateSchema.safeParse(
      create({
        startsAt: "2026-03-08T00:00:00Z",
        endsAt: "2026-03-09T00:00:00Z",
        allDay: true,
      }),
    ).success,
    false,
  );
  assert.equal(
    S.calendarEventCreateSchema.safeParse(
      create({
        startsAt: "2026-03-08T05:00:00.001Z",
        endsAt: "2026-03-09T04:00:00Z",
        allDay: true,
      }),
    ).success,
    false,
  );
});

test("updates/deletes require positive versions, explicit scope and original occurrence identity", () => {
  const identity = {
    version: 1,
    scope: "OCCURRENCE",
    occurrenceStartAt: "2026-03-08T14:00:00Z",
  };
  assert.equal(
    S.calendarItemUpdateSchema.safeParse({ ...identity, title: "Moved" })
      .success,
    true,
  );
  assert.equal(S.calendarItemDeleteSchema.safeParse(identity).success, true);
  assert.equal(
    S.calendarItemDeleteSchema.safeParse({ version: 1, scope: "SERIES" })
      .success,
    true,
  );
  for (const bad of [
    { version: 0, scope: "SERIES", title: "X" },
    { version: 1, scope: "ALL", title: "X" },
    { version: 1, scope: "OCCURRENCE", title: "X" },
    {
      version: 1,
      scope: "SERIES",
      occurrenceStartAt: identity.occurrenceStartAt,
      title: "X",
    },
    { ...identity, timeZone: "UTC" },
    { ...identity, recurrence: null },
    { ...identity, recurrence: { frequency: "DAILY", interval: 1 } },
    { ...identity, workspaceId: randomUUID() },
    { ...identity, id: randomUUID() },
    { ...identity, status: "IN_PROGRESS" },
    { ...identity },
    { version: 1, scope: "SERIES" },
    { version: 1, scope: "SERIES", title: undefined },
  ])
    assert.equal(
      S.calendarItemUpdateSchema.safeParse(bad).success,
      false,
      JSON.stringify(bad),
    );
  for (const bad of [
    { version: 1, scope: "OCCURRENCE" },
    { ...identity, version: 0 },
    { ...identity, title: "bad" },
    { version: 1 },
  ])
    assert.equal(S.calendarItemDeleteSchema.safeParse(bad).success, false);
});

test("updates validate provided schedule but permit safe partial fields for merged backend validation", () => {
  const base = { version: 1, scope: "SERIES" };
  assert.equal(
    S.calendarItemUpdateSchema.safeParse({
      ...base,
      startsAt: "2026-03-09T10:00:00Z",
    }).success,
    true,
  );
  assert.equal(
    S.calendarItemUpdateSchema.safeParse({ ...base, allDay: false }).success,
    true,
  );
  assert.equal(
    S.calendarItemUpdateSchema.safeParse({ ...base, recurrence: null }).success,
    true,
  );
  assert.equal(
    S.calendarItemUpdateSchema.safeParse({
      ...base,
      startsAt: "2026-03-09T10:00:00Z",
      endsAt: "2026-03-09T09:00:00Z",
    }).success,
    false,
  );
  assert.equal(
    S.calendarItemUpdateSchema.safeParse({
      ...base,
      startsAt: "2026-03-09T10:00:00Z",
      timeZone: "UTC",
      allDay: true,
    }).success,
    false,
  );
});

test("range schema is strict, positive, at most 62 days and bounded/coerced", () => {
  const range = {
    from: "2026-01-01T00:00:00Z",
    to: "2026-03-04T00:00:00Z",
    timeZone: "UTC",
  };
  assert.equal(S.calendarRangeSchema.parse(range).limit, 100);
  assert.equal(
    S.calendarRangeSchema.parse({ ...range, limit: "200" }).limit,
    200,
  );
  for (const bad of [
    { ...range, to: "2026-03-04T00:00:00.001Z" },
    { ...range, to: range.from },
    { ...range, to: "2025-12-31T00:00:00Z" },
    { ...range, limit: 201 },
    { ...range, limit: 0 },
    { ...range, limit: 1.5 },
    { ...range, cursor: "" },
    { ...range, cursor: "x".repeat(2049) },
    { ...range, projectId: "bad" },
    { ...range, userId: randomUUID() },
  ])
    assert.equal(S.calendarRangeSchema.safeParse(bad).success, false);
});

test("New York DST gap shifts forward; overlap chooses earlier instant", () => {
  assert.equal(
    S.calendarLocalToUtc("2026-03-08T02:30", "America/New_York"),
    "2026-03-08T07:30:00.000Z",
  );
  assert.equal(
    S.calendarUtcToLocal("2026-03-08T07:30:00Z", "America/New_York"),
    "2026-03-08T03:30",
  );
  assert.equal(
    S.calendarLocalToUtc("2026-11-01T01:30", "America/New_York"),
    "2026-11-01T05:30:00.000Z",
  );
  assert.equal(
    S.calendarUtcToLocal("2026-11-01T06:30:00Z", "America/New_York"),
    "2026-11-01T01:30",
  );
});

test("Berlin gap and overlap obey compatible policy independently of host timezone", () => {
  assert.equal(
    S.calendarLocalToUtc("2026-03-29T02:30", "Europe/Berlin"),
    "2026-03-29T01:30:00.000Z",
  );
  assert.equal(
    S.calendarLocalToUtc("2026-10-25T02:30", "Europe/Berlin"),
    "2026-10-25T00:30:00.000Z",
  );
});

test("Lord Howe half-hour DST and Apia full skipped day are resolved robustly", () => {
  assert.equal(
    S.calendarLocalToUtc("2026-10-04T02:15", "Australia/Lord_Howe"),
    "2026-10-03T15:45:00.000Z",
  );
  assert.equal(
    S.calendarUtcToLocal("2026-10-03T15:45:00Z", "Australia/Lord_Howe"),
    "2026-10-04T02:45",
  );
  assert.equal(
    S.calendarLocalToUtc("2026-04-05T01:45", "Australia/Lord_Howe"),
    "2026-04-04T14:45:00.000Z",
  );
  assert.equal(
    S.calendarLocalToUtc("2011-12-30T12:00", "Pacific/Apia"),
    "2011-12-30T22:00:00.000Z",
  );
  assert.equal(
    S.calendarUtcToLocal("2011-12-30T22:00:00Z", "Pacific/Apia"),
    "2011-12-31T12:00",
  );
});

test("UTC/local conversion validates shape/date and supports quarter-hour offsets and seconds", () => {
  assert.equal(
    S.calendarLocalToUtc("2026-01-01T00:00:35", "Asia/Kathmandu"),
    "2025-12-31T18:15:35.000Z",
  );
  assert.equal(
    S.calendarUtcToLocal("2025-12-31T18:15:35.999Z", "Asia/Kathmandu"),
    "2026-01-01T00:00",
  );
  for (const bad of [
    "2026-02-29T09:00",
    "2026-01-01",
    "2026-01-01T24:00",
    "2026-01-01T09:00Z",
    "2026-01-01T09:00+01:00",
    "2026-01-01T09:00:00.001",
  ])
    assert.throws(() => S.calendarLocalToUtc(bad, "UTC"));
  assert.throws(() => S.calendarUtcToLocal("2026-01-01T00:00:00+00:00", "UTC"));
  assert.throws(() => S.calendarLocalToUtc("2026-01-01T00:00", "Wrong/Zone"));
});

test("daily recurrence preserves wall clock, seconds, milliseconds and actual duration across spring DST", () => {
  const items = expand({
    startsAt: "2026-03-07T14:00:35.123Z",
    endsAt: "2026-03-07T15:30:35.456Z",
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  assert.deepEqual(
    items.map((x) => x.startsAt),
    [
      "2026-03-07T14:00:35.123Z",
      "2026-03-08T13:00:35.123Z",
      "2026-03-09T13:00:35.123Z",
    ],
  );
  for (const item of items) {
    assert.equal(Date.parse(item.endsAt) - Date.parse(item.startsAt), 5400333);
    assert.equal(item.originalStartAt, item.startsAt);
    assert.equal(
      S.calendarUtcToLocal(item.startsAt, "America/New_York").slice(-5),
      "09:00",
    );
  }
});

test("a gap affects only that recurrence, not the subsequent anchor wall time", () => {
  const items = expand({
    startsAt: "2026-03-07T07:30:00Z",
    endsAt: "2026-03-07T08:30:00Z",
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  assert.deepEqual(
    items.map((x) => x.startsAt),
    [
      "2026-03-07T07:30:00.000Z",
      "2026-03-08T07:30:00.000Z",
      "2026-03-09T06:30:00.000Z",
    ],
  );
});

test("daily recurrence across autumn overlap uses earlier occurrence and 25-hour spacing", () => {
  const items = expand({
    startsAt: "2026-10-31T05:30:00Z",
    endsAt: "2026-10-31T06:30:00Z",
    from: "2026-10-31T00:00:00Z",
    to: "2026-11-04T00:00:00Z",
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  assert.deepEqual(
    items.map((x) => x.startsAt),
    [
      "2026-10-31T05:30:00.000Z",
      "2026-11-01T05:30:00.000Z",
      "2026-11-02T06:30:00.000Z",
    ],
  );
});

test("weekly multi-day interval uses ISO weeks, sorted unique output and counts DTSTART", () => {
  const items = expand({
    startsAt: "2026-03-04T14:00:00Z",
    endsAt: "2026-03-04T15:00:00Z",
    from: "2026-03-01T00:00:00Z",
    to: "2026-04-01T00:00:00Z",
    recurrence: {
      frequency: "WEEKLY",
      interval: 2,
      byWeekday: [7, 1, 3],
      count: 5,
    },
  });
  assert.deepEqual(
    items.map((x) => x.startsAt),
    [
      "2026-03-04T14:00:00.000Z",
      "2026-03-08T13:00:00.000Z",
      "2026-03-16T13:00:00.000Z",
      "2026-03-18T13:00:00.000Z",
      "2026-03-22T13:00:00.000Z",
    ],
  );
});

test("weekly default weekday and daily intervals are based on the anchor, not query start", () => {
  assert.deepEqual(
    expand({ recurrence: { frequency: "DAILY", interval: 2 } }).map(
      (x) => x.startsAt,
    ),
    [
      "2026-03-07T14:00:00.000Z",
      "2026-03-09T13:00:00.000Z",
      "2026-03-11T13:00:00.000Z",
    ],
  );
  const items = expand({
    recurrence: { frequency: "WEEKLY", interval: 1 },
    to: "2026-03-23T00:00:00Z",
  });
  assert.deepEqual(
    items.map((x) => x.startsAt),
    [
      "2026-03-07T14:00:00.000Z",
      "2026-03-14T13:00:00.000Z",
      "2026-03-21T13:00:00.000Z",
    ],
  );
});

test("monthly 31st skips short months without clamping or count loss", () => {
  const base = {
    startsAt: "2026-01-31T09:00:00Z",
    endsAt: "2026-01-31T10:00:00Z",
    timeZone: "UTC",
    recurrence: { frequency: "MONTHLY", interval: 1, count: 3 },
  };
  assert.deepEqual(
    expand({
      ...base,
      from: "2026-03-01T00:00:00Z",
      to: "2026-04-01T00:00:00Z",
    }).map((x) => x.startsAt),
    ["2026-03-31T09:00:00.000Z"],
  );
  assert.deepEqual(
    expand({
      ...base,
      from: "2026-05-01T00:00:00Z",
      to: "2026-06-01T00:00:00Z",
    }).map((x) => x.startsAt),
    ["2026-05-31T09:00:00.000Z"],
  );
  assert.deepEqual(
    expand({
      ...base,
      from: "2026-07-01T00:00:00Z",
      to: "2026-08-01T00:00:00Z",
    }),
    [],
  );
});

test("monthly interval stays anchored across year boundary", () => {
  assert.deepEqual(
    expand({
      startsAt: "2025-12-31T09:00:00Z",
      endsAt: "2025-12-31T10:00:00Z",
      timeZone: "UTC",
      recurrence: { frequency: "MONTHLY", interval: 2 },
      from: "2026-01-01T00:00:00Z",
      to: "2026-03-01T00:00:00Z",
    }),
    [],
  ); // February 31 is skipped, not Feb 28 or March 3.
});

test("yearly Feb29 skips non-leap years, including century 2100", () => {
  const base = {
    startsAt: "2096-02-29T09:00:00Z",
    endsAt: "2096-02-29T10:00:00Z",
    timeZone: "UTC",
    recurrence: { frequency: "YEARLY", interval: 1, count: 2 },
  };
  assert.deepEqual(
    expand({
      ...base,
      from: "2100-02-01T00:00:00Z",
      to: "2100-04-01T00:00:00Z",
    }),
    [],
  );
  assert.deepEqual(
    expand({
      ...base,
      from: "2104-02-01T00:00:00Z",
      to: "2104-04-01T00:00:00Z",
    }).map((x) => x.startsAt),
    ["2104-02-29T09:00:00.000Z"],
  );
  assert.deepEqual(
    expand({
      ...base,
      from: "2108-02-01T00:00:00Z",
      to: "2108-04-01T00:00:00Z",
    }),
    [],
  );
});

test("count is global from anchor even when requested window starts later", () => {
  assert.deepEqual(
    expand({
      recurrence: { frequency: "DAILY", interval: 1, count: 2 },
      from: "2026-03-09T00:00:00Z",
    }),
    [],
  );
  assert.equal(
    expand({ recurrence: { frequency: "DAILY", interval: 1, count: 1 } })
      .length,
    1,
  );
});

test("until is inclusive, earlier until excludes DTSTART, and window end remains exclusive", () => {
  const recurrence = {
    frequency: "DAILY",
    interval: 1,
    until: "2026-03-08T13:00:00Z",
  };
  assert.equal(expand({ recurrence }).length, 2);
  assert.equal(expand({ recurrence, to: recurrence.until }).length, 1);
  assert.deepEqual(
    expand({ recurrence: { ...recurrence, until: "2026-03-06T00:00:00Z" } }),
    [],
  );
});

test("nonrecurring items follow half-open overlap and zero-duration task deadlines", () => {
  const base = {
    startsAt: "2026-03-07T14:00:00Z",
    endsAt: "2026-03-07T15:00:00Z",
    recurrence: null,
    from: "2026-03-07T15:00:00Z",
  };
  assert.deepEqual(expand(base), []);
  assert.equal(expand({ ...base, from: "2026-03-07T14:59:59Z" }).length, 1);
  assert.deepEqual(
    expand({ ...base, from: "2026-03-07T00:00:00Z", to: base.startsAt }),
    [],
  );
  const point = { ...base, endsAt: base.startsAt, from: base.startsAt };
  assert.equal(expand(point).length, 1);
  assert.deepEqual(expand({ ...point, from: "2026-03-07T14:00:00.001Z" }), []);
});

test("long events starting before the window are included by optimized recurrence seek", () => {
  const items = expand({
    startsAt: "2020-01-01T09:00:00Z",
    endsAt: "2020-01-11T09:00:00Z",
    timeZone: "UTC",
    from: "2026-03-01T00:00:00Z",
    to: "2026-03-02T00:00:00Z",
  });
  assert.equal(items.length, 11);
  assert.equal(items[0].startsAt, "2026-02-19T09:00:00.000Z");
});

test("uncounted ancient daily series seek rather than exceeding iteration limits", () => {
  const items = expand({
    startsAt: "1600-01-01T09:00:00Z",
    endsAt: "1600-01-01T10:00:00Z",
    timeZone: "UTC",
    from: "2026-03-01T00:00:00Z",
    to: "2026-03-04T00:00:00Z",
  });
  assert.deepEqual(
    items.map((x) => x.startsAt),
    [
      "2026-03-01T09:00:00.000Z",
      "2026-03-02T09:00:00.000Z",
      "2026-03-03T09:00:00.000Z",
    ],
  );
});

test("recurrence generation rejects unsafe input and output overflow instead of silently truncating", () => {
  assert.throws(() => expand({ max: 1 }), /output limit/);
  for (const max of [0, -1, 1.5, 10001, Infinity, NaN])
    assert.throws(() => expand({ max }));
  assert.throws(() => expand({ endsAt: "2026-03-07T13:00:00Z" }), /precede/);
  assert.throws(() =>
    expand({ from: "2026-03-07T00:00:00Z", to: "2026-05-09T00:00:00Z" }),
  );
  assert.throws(() =>
    expand({ recurrence: { frequency: "MINUTELY", interval: 1 } }),
  );
});

test("canonical recurrence persistence sorts weekdays and rejects arbitrary RRULE/malformed JSON", () => {
  const rule = {
    count: 5,
    interval: 2,
    byWeekday: [7, 1, 3],
    frequency: "WEEKLY",
  };
  const stored =
    '{"frequency":"WEEKLY","interval":2,"byWeekday":[1,3,7],"count":5}';
  assert.equal(S.calendarRecurrenceToString(rule), stored);
  assert.deepEqual(S.calendarRecurrenceFromString(stored), {
    frequency: "WEEKLY",
    interval: 2,
    byWeekday: [1, 3, 7],
    count: 5,
  });
  assert.equal(
    S.calendarRecurrenceToString(S.calendarRecurrenceFromString(stored)),
    stored,
  );
  assert.equal(
    S.calendarRecurrenceToString({
      frequency: "DAILY",
      interval: 1,
      until: "2026-01-01T00:00:00Z",
    }),
    '{"frequency":"DAILY","interval":1,"until":"2026-01-01T00:00:00.000Z"}',
  );
  for (const bad of [
    "FREQ=DAILY;INTERVAL=1",
    "{",
    "null",
    "[]",
    '{"frequency":"DAILY","interval":1,"BYSETPOS":1}',
    "x".repeat(2049),
  ])
    assert.throws(() => S.calendarRecurrenceFromString(bad));
});

test("daily sequences in multiple IANA zones remain sorted, unique and exactly anchored", () => {
  for (const timeZone of [
    "UTC",
    "America/New_York",
    "Europe/Berlin",
    "Australia/Lord_Howe",
    "Asia/Kathmandu",
  ]) {
    for (const month of ["03", "10"]) {
      const startsAt = S.calendarLocalToUtc(
        `2026-${month}-01T09:15:20`,
        timeZone,
      );
      const items = expand({
        startsAt,
        endsAt: date(Date.parse(startsAt) + 3600000),
        timeZone,
        recurrence: { frequency: "DAILY", interval: 1, count: 40 },
        from: date(Date.parse(startsAt) - day),
        to: date(Date.parse(startsAt) + 42 * day),
      });
      assert.equal(items.length, 40);
      assert.equal(new Set(items.map((x) => x.startsAt)).size, 40);
      for (let i = 0; i < items.length; i++) {
        assert.equal(
          S.calendarUtcToLocal(items[i].startsAt, timeZone).slice(-5),
          "09:15",
        );
        assert.equal(
          Date.parse(items[i].endsAt) - Date.parse(items[i].startsAt),
          3600000,
        );
        if (i) assert.ok(items[i].startsAt > items[i - 1].startsAt);
      }
    }
  }
});

test("optimized seeking agrees with generation from DTSTART for every supported frequency", () => {
  for (const timeZone of ["UTC", "America/New_York", "Australia/Lord_Howe"]) {
    for (const frequency of ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]) {
      for (const interval of [1, 2, 7, 52]) {
        const startsAt = S.calendarLocalToUtc("2024-01-31T02:30", timeZone);
        const recurrence = {
          frequency,
          interval,
          ...(frequency === "WEEKLY" ? { byWeekday: [1, 4, 7] } : {}),
        };
        const input = {
          startsAt,
          endsAt: date(Date.parse(startsAt) + 3 * day),
          timeZone,
          from: "2026-03-01T00:00:00Z",
          to: "2026-04-15T00:00:00Z",
          recurrence,
        };
        assert.deepEqual(
          expand(input),
          expand({
            ...input,
            recurrence: { ...recurrence, count: 1000 },
          }),
          `${timeZone} ${frequency} ${interval}`,
        );
      }
    }
  }
});

test("Apia skipped-day recurrence has no duplicate instants and keeps its wall-clock anchor", () => {
  const items = expand({
    startsAt: "2011-12-29T22:00:00Z",
    endsAt: "2011-12-29T23:00:00Z",
    timeZone: "Pacific/Apia",
    from: "2011-12-29T00:00:00Z",
    to: "2012-01-03T00:00:00Z",
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  assert.deepEqual(
    items.map((x) => x.startsAt),
    [
      "2011-12-29T22:00:00.000Z",
      "2011-12-30T22:00:00.000Z",
      "2011-12-31T22:00:00.000Z",
    ],
  );
  assert.deepEqual(
    items.map((x) => S.calendarUtcToLocal(x.startsAt, "Pacific/Apia")),
    ["2011-12-29T12:00", "2011-12-31T12:00", "2012-01-01T12:00"],
  );
});
