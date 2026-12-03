// PHASE8: pure notification helpers — DST, time zones, quiet hours, backoff, preferences, links.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const S = require("../dist/index.js");
test("timed reminder = start − lead as an exact instant, also across a DST change", () => {
  const r = (startsAt, lead) => S.reminderFireAt({ startsAt, allDay: false, itemTimeZone: "Europe/Berlin", recipientTimeZone: "Europe/Berlin", leadMinutes: lead });
  assert.equal(r("2026-03-29T08:00:00.000Z", 60), "2026-03-29T07:00:00.000Z");
  // 03:30 Berlin (after spring-forward at 02:00) minus 120 min → 00:30 local wall clock, 23:30Z.
  assert.equal(r("2026-03-29T01:30:00.000Z", 120), "2026-03-28T23:30:00.000Z");
  assert.equal(r("2026-10-25T01:30:00.000Z", 1440), "2026-10-24T01:30:00.000Z");
});
test("all-day reminder fires 09:00 in the RECIPIENT zone on the item's local date (DST-aware)", () => {
  const f = (startsAt, itemTz, recipientTz, lead = 15) => S.reminderFireAt({ startsAt, allDay: true, itemTimeZone: itemTz, recipientTimeZone: recipientTz, leadMinutes: lead });
  // Berlin all-day 2026-03-29 (spring-forward day): local midnight = 2026-03-28T23:00Z; 09:00 CEST = 07:00Z.
  assert.equal(f("2026-03-28T23:00:00.000Z", "Europe/Berlin", "Europe/Berlin"), "2026-03-29T07:00:00.000Z");
  // Berlin all-day 2026-10-25 (fall-back day): 09:00 CET = 08:00Z.
  assert.equal(f("2026-10-24T22:00:00.000Z", "Europe/Berlin", "Europe/Berlin"), "2026-10-25T08:00:00.000Z");
  // Same item, Tokyo recipient: 09:00 JST on 2026-03-29 = 00:00Z.
  assert.equal(f("2026-03-28T23:00:00.000Z", "Europe/Berlin", "Asia/Tokyo"), "2026-03-29T00:00:00.000Z");
  // New York recipient, US DST began 2026-03-08: 09:00 EDT = 13:00Z.
  assert.equal(f("2026-03-08T05:00:00.000Z", "America/New_York", "America/New_York"), "2026-03-08T13:00:00.000Z");
  // lead of one day → previous day 09:00.
  assert.equal(f("2026-03-28T23:00:00.000Z", "Europe/Berlin", "Europe/Berlin", 1440), "2026-03-28T08:00:00.000Z");
});
test("quiet hours wrap midnight and end at the next local wall clock, DST-aware", () => {
  const q = { enabled: true, start: "22:00", end: "08:00" };
  assert.equal(S.quietHoursEnd("2026-06-01T12:00:00.000Z", "Europe/Berlin", q), null); // 14:00 local
  assert.equal(S.quietHoursEnd("2026-06-01T21:30:00.000Z", "Europe/Berlin", q), "2026-06-02T06:00:00.000Z"); // 23:30 → 08:00 CEST
  assert.equal(S.quietHoursEnd("2026-06-02T03:00:00.000Z", "Europe/Berlin", q), "2026-06-02T06:00:00.000Z"); // 05:00 → 08:00
  // Night of the fall-back change: 23:00 CEST on 24 Oct → ends 08:00 CET on 25 Oct = 07:00Z.
  assert.equal(S.quietHoursEnd("2026-10-24T21:00:00.000Z", "Europe/Berlin", q), "2026-10-25T07:00:00.000Z");
  // Non-wrapping window and disabled / empty window.
  assert.equal(S.quietHoursEnd("2026-06-01T12:30:00.000Z", "UTC", { enabled: true, start: "12:00", end: "13:00" }), "2026-06-01T13:00:00.000Z");
  assert.equal(S.quietHoursEnd("2026-06-01T12:30:00.000Z", "UTC", { enabled: false, start: "12:00", end: "13:00" }), null);
  assert.equal(S.quietHoursEnd("2026-06-01T12:30:00.000Z", "UTC", { enabled: true, start: "12:00", end: "12:00" }), null);
});
test("retry backoff is exponential and capped", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((a) => S.retryDelayMs(a, 1000, 10000)), [1000, 2000, 4000, 8000, 10000]);
  assert.throws(() => S.retryDelayMs(0, 1000, 10000));
});
test("preferences: tolerant defaults, strict updates, mandatory SYSTEM in-app, channel decision", () => {
  const d = S.resolveNotificationPreferences(null);
  assert.equal(d.timeZone, "UTC");
  assert.equal(d.reminders.taskLeadMinutes, 60);
  const broken = S.resolveNotificationPreferences({ timeZone: "Not/AZone", preferences: { notifications: { categories: "x" } } });
  assert.equal(broken.timeZone, "UTC");
  assert.deepEqual(broken.categories, S.defaultNotificationPreferences.categories);
  const valid = { ...d, categories: { ...d.categories, SYSTEM: { inApp: false, email: true } } };
  assert.equal(S.notificationPreferencesSchema.safeParse(valid).success, true);
  assert.equal(S.notificationPreferencesSchema.safeParse({ ...d, extra: 1 }).success, false);
  assert.equal(S.notificationPreferencesSchema.safeParse({ ...d, reminders: { ...d.reminders, taskLeadMinutes: 7 } }).success, false);
  assert.equal(S.notificationPreferencesSchema.safeParse({ ...d, quietHours: { enabled: true, start: "25:00", end: "08:00" } }).success, false);
  assert.equal(S.notificationPreferencesSchema.safeParse({ ...d, timeZone: "+03:00" }).success, false);
  const stored = S.resolveNotificationPreferences({ inAppNotifications: false, emailNotifications: true, preferences: { notifications: { ...S.defaultNotificationPreferences, categories: { ...S.defaultNotificationPreferences.categories, SYSTEM: { inApp: false, email: true }, ASSIGNMENT: { inApp: true, email: true } } } } });
  assert.deepEqual(S.notificationChannels(stored, "SYSTEM"), { inApp: true, email: true });
  assert.deepEqual(S.notificationChannels(stored, "ASSIGNMENT"), { inApp: false, email: true });
  assert.deepEqual(S.notificationChannels({ ...stored, emailEnabled: false }, "ASSIGNMENT"), { inApp: false, email: false });
});
test("only internal notification links are rendered; list query is bounded", () => {
  assert.equal(S.safeNotificationLink("/projects/1f0e"), "/projects/1f0e");
  assert.equal(S.safeNotificationLink("/tasks?task=abc"), "/tasks?task=abc");
  for (const bad of ["javascript:alert(1)", "//evil.example", "https://evil.example", "/admin", "/projects/../x", 5])
    assert.equal(S.safeNotificationLink(bad), null);
  assert.equal(S.notificationListQuerySchema.safeParse({ limit: "51" }).success, false);
  assert.equal(S.notificationListQuerySchema.parse({}).filter, "all");
  assert.equal(S.notificationListQuerySchema.safeParse({ filter: "deleted" }).success, false);
});
