// PHASE8 Notifications: real HTTP API + real worker (outbox dispatcher + reminder scheduler) +
// real PostgreSQL (FORCE RLS) + real Redis (pub/sub, limits) + real file mail transport.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const S = require("@taskflow/shared");
const H = require("./helpers-phase8.cjs");
const base = "http://127.0.0.1:4321";
let api, worker, A, B, C;
const N = (o) => `organizations/${o.org}/notifications`;
const prefsOf = async (x) => (await x.c.call("notification-preferences")).data;
async function setPrefs(x, change) {
  const p = await prefsOf(x);
  return H.ok(x.c, "notification-preferences", "PATCH", change(structuredClone(p)));
}
async function task(owner, body) {
  return H.ok(owner.c, `organizations/${owner.org}/tasks`, "POST", body, 201);
}
async function comment(x, org, t, text = "Тело-обсуждения " + randomUUID()) {
  const fresh = await H.ok(x.c, `organizations/${org}/tasks/${t.id}`);
  return H.ok(x.c, `organizations/${org}/tasks/${t.id}/comments`, "POST", { body: text, version: fresh.version }, 201);
}
async function list(x, query = "") {
  return H.ok(x.c, N(x) + query);
}
async function outboxFor(o, id) {
  return H.scoped(o.org, o.user.id, (tx) => tx.outboxEvent.findFirst({ where: { organizationId: o.org, eventType: "notification.created", resourceId: id } }));
}
before(async () => {
  worker = await H.startWorker(4322, { NOTIFICATION_EMAIL_HOURLY_LIMIT: "3", REMINDER_TICK_MS: "1500" });
  api = await H.startApi(4321, { REALTIME_MAX_STREAMS_PER_USER: "2" });
  A = await H.register(base);
  B = await H.join(base, A, "MEMBER");
  C = await H.register(base);
});
after(async () => {
  await H.stop(api);
  await H.stop(worker);
  await H.cleanup();
});

test("comment notification: recipient only (never the actor), live SSE push, content-free outbox", async () => {
  const stream = await H.openStream(base, A.c);
  assert.equal(stream.status, 200);
  await H.waitFor(() => stream.events.some((e) => e.event === "ready"), "stream ready");
  const t = await task(A, { title: "Задача для обсуждения " + randomUUID().slice(0, 6) });
  await comment(B, A.org, t);
  const pushed = await H.waitFor(() => stream.events.find((e) => e.event === "notification.created"), "SSE notification.created");
  assert.equal(pushed.data.organizationId, A.org);
  assert.deepEqual(Object.keys(pushed.data).sort(), ["notificationId", "occurredAt", "organizationId", "type"]);
  const mine = await list(A);
  const n = mine.data.find((x) => x.id === pushed.data.notificationId);
  assert.ok(n, "pushed id is in the center");
  assert.equal(n.kind, "COMMENT");
  assert.match(n.title, /Новый комментарий к задаче/);
  assert.equal(n.link, "/tasks");
  assert.equal(n.readAt, null);
  assert.ok(mine.unread >= 1);
  // The commenter (actor) gets nothing.
  assert.equal((await list(B)).data.length, 0);
  // Outbox payload carries no title/content.
  const ev = await outboxFor(A, n.id);
  assert.deepEqual(ev.payload, { kind: "COMMENT" });
  await H.waitFor(async () => (await outboxFor(A, n.id)).publishedAt, "dispatcher published");
  stream.close();
});

test("center state: read/unread/archive/restore/read-all are idempotent and scoped to the caller (IDOR → 404, other tenant → 403)", async () => {
  const t = await task(A, { title: "Состояния " + randomUUID().slice(0, 6) });
  await comment(B, A.org, t);
  await comment(B, A.org, t);
  const items = await H.waitFor(async () => { const l = await list(A, "?filter=unread"); return l.data.length >= 2 ? l : null; }, "2 unread");
  const [n1, n2] = items.data;
  const read = await H.ok(A.c, `${N(A)}/${n1.id}/read`, "POST", {});
  assert.ok(read.notification.readAt);
  const again = await H.ok(A.c, `${N(A)}/${n1.id}/read`, "POST", {});
  assert.equal(again.notification.readAt, read.notification.readAt, "second read keeps first timestamp");
  assert.equal((await H.ok(A.c, `${N(A)}/${n1.id}/unread`, "POST", {})).notification.readAt, null);
  const archived = await H.ok(A.c, `${N(A)}/${n2.id}/archive`, "POST", {});
  assert.ok(archived.notification.archivedAt && archived.notification.readAt, "archive also marks read");
  assert.equal((await list(A)).data.some((x) => x.id === n2.id), false);
  assert.equal((await list(A, "?filter=archived")).data.some((x) => x.id === n2.id), true);
  assert.equal((await H.ok(A.c, `${N(A)}/${n2.id}/restore`, "POST", {})).notification.archivedAt, null);
  const all = await H.ok(A.c, `${N(A)}/read-all`, "POST", {});
  assert.equal(all.unread, 0);
  assert.equal((await H.ok(A.c, `${N(A)}/unread-count`)).unread, 0);
  // Another member of the SAME organization cannot touch A's notification (indistinguishable from missing).
  for (const op of ["read", "archive"]) {
    const r = await B.c.call(`${N(B)}/${n1.id}/${op}`, "POST", {});
    assert.equal(r.status, 404);
  }
  // A foreign tenant: no membership → 403; its own org path with A's id → 404.
  assert.equal((await C.c.call(N(A))).status, 403);
  assert.equal((await C.c.call(`${N(A)}/${n1.id}/read`, "POST", {})).status, 403);
  assert.equal((await C.c.call(`${N(C)}/${n1.id}/read`, "POST", {})).status, 404);
  // Validation, unknown ops and CSRF.
  assert.equal((await A.c.call(`${N(A)}/not-a-uuid/read`, "POST", {})).status, 400);
  assert.equal((await A.c.call(`${N(A)}/${n1.id}/delete`, "POST", {})).status, 404);
  assert.equal((await A.c.call(N(A) + "?filter=deleted")).status, 400);
  assert.equal((await A.c.call(`${N(A)}/read-all`, "POST", {}, { csrf: false })).status, 403);
  // Cursor pagination is bound to the caller + filter.
  const p1 = await list(A, "?limit=1");
  assert.equal(p1.data.length, 1);
  assert.ok(p1.pageInfo.nextCursor);
  const p2 = await list(A, "?limit=1&cursor=" + p1.pageInfo.nextCursor);
  assert.notEqual(p2.data[0].id, p1.data[0].id);
  assert.equal((await A.c.call(N(A) + "?filter=unread&cursor=" + p1.pageInfo.nextCursor)).status, 400);
});

test("preferences: defaults, strict validation, SYSTEM in-app mandatory, all channels off → nothing stored", async () => {
  const d = await prefsOf(C);
  assert.deepEqual(d.categories, S.defaultNotificationPreferences.categories);
  assert.equal(d.timeZone, "UTC");
  const bad = await C.c.call("notification-preferences", "PATCH", { ...d, reminders: { ...d.reminders, taskLeadMinutes: 7 } });
  assert.equal(bad.status, 400);
  assert.equal((await C.c.call("notification-preferences", "PATCH", { ...d, extra: true })).status, 400);
  assert.equal((await C.c.call("notification-preferences", "PATCH", { ...d, timeZone: "Mars/Base" })).status, 400);
  const saved = await setPrefs(C, (p) => ({ ...p, timeZone: "Europe/Berlin", categories: { ...p.categories, SYSTEM: { inApp: false, email: false } } }));
  assert.equal(saved.categories.SYSTEM.inApp, true, "security notices cannot be silenced in-app");
  assert.equal(saved.timeZone, "Europe/Berlin");
  assert.equal((await prefsOf(C)).timeZone, "Europe/Berlin");
  const audit = await H.db.authAudit.count({ where: { userId: C.user.id, action: "notification.preferences_updated" } });
  assert.equal(audit, 1);
  // B turns COMMENT fully off → A's comment on B's task creates no row at all.
  await setPrefs(B, (p) => ({ ...p, categories: { ...p.categories, COMMENT: { inApp: false, email: false } } }));
  const t = await task(B, { title: "Тихая задача" });
  await comment(A, A.org, t);
  await H.sleep(500);
  const rows = await H.scoped(A.org, A.user.id, (tx) => tx.notification.count({ where: { organizationId: A.org, recipientId: B.memberId, kind: "COMMENT" } }));
  assert.equal(rows, 0);
  await setPrefs(B, (p) => ({ ...p, categories: { ...p.categories, COMMENT: { inApp: true, email: false } } }));
});

test("email channel: sent once even when the outbox event is replayed; per-user hourly limit; preference re-checked at send time", async () => {
  const owner = await H.register(base);
  const member = await H.join(base, owner);
  await setPrefs(owner, (p) => ({ ...p, emailEnabled: true, categories: { ...p.categories, COMMENT: { inApp: true, email: true } } }));
  const t = await task(owner, { title: "Письма " + randomUUID().slice(0, 6) });
  await comment(member, owner.org, t);
  const [mail] = await H.mails(owner.email, "notification", 1);
  assert.match(mail.subject, /Новый комментарий к задаче/);
  assert.match(mail.text, /\/notifications/);
  assert.equal(mail.text.includes("Тело-обсуждения"), false, "comment body is never emailed");
  const n = (await list(owner)).data[0];
  await H.waitFor(async () => (await outboxFor(owner, n.id))?.publishedAt, "published");
  // Replay the SAME event (at-least-once semantics): no second email.
  await H.scoped(owner.org, owner.user.id, (tx) => tx.outboxEvent.updateMany({ where: { organizationId: owner.org, resourceId: n.id }, data: { publishedAt: null, attempts: 0 } }));
  await H.waitFor(async () => (await outboxFor(owner, n.id))?.publishedAt, "re-published");
  assert.equal((await H.readMails(owner.email, "notification")).length, 1);
  const ledger = await H.scoped(owner.org, owner.user.id, (tx) => tx.notificationDelivery.findMany({ where: { organizationId: owner.org, notificationId: n.id } }));
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].status, "SENT");
  // Limit = 3/hour in this worker: comments 2 and 3 send, comment 4 is SKIPPED (in-app still delivered).
  for (let i = 0; i < 3; i++) await comment(member, owner.org, t);
  await H.mails(owner.email, "notification", 3);
  const skipped = await H.waitFor(() => H.scoped(owner.org, owner.user.id, (tx) => tx.notificationDelivery.findFirst({ where: { organizationId: owner.org, status: "SKIPPED", lastErrorCode: "RATE_LIMITED" } })), "rate limited delivery");
  assert.ok(skipped);
  await H.sleep(300);
  assert.equal((await H.readMails(owner.email, "notification")).length, 3);
  assert.equal((await list(owner, "?filter=unread")).data.filter((x) => x.kind === "COMMENT").length, 4);
  // Preference switched off after creation: re-checked at send time → SKIPPED PREFERENCE_OFF.
  const other = await H.register(base);
  const m2 = await H.join(base, other);
  await setPrefs(other, (p) => ({ ...p, emailEnabled: true, categories: { ...p.categories, COMMENT: { inApp: true, email: true } } }));
  await H.stop(worker);
  const t2 = await task(other, { title: "Передумал" });
  await comment(m2, other.org, t2);
  await setPrefs(other, (p) => ({ ...p, emailEnabled: false }));
  worker = await H.startWorker(4322, { NOTIFICATION_EMAIL_HOURLY_LIMIT: "3", REMINDER_TICK_MS: "1500" });
  const off = await H.waitFor(() => H.scoped(other.org, other.user.id, (tx) => tx.notificationDelivery.findFirst({ where: { organizationId: other.org, lastErrorCode: "PREFERENCE_OFF" } })), "preference off");
  assert.equal(off.status, "SKIPPED");
  assert.equal((await H.readMails(other.email, "notification")).length, 0);
});

test("quiet hours: email deferred to the end of the recipient's local quiet window (in-app immediate)", async () => {
  const owner = await H.register(base);
  const member = await H.join(base, owner);
  const zone = "Asia/Tokyo";
  const local = S.calendarUtcToLocal(new Date().toISOString().replace(/\.\d+Z$/, ".000Z"), zone);
  const hh = Number(local.slice(11, 13));
  const pad = (h) => String((h + 24) % 24).padStart(2, "0") + ":00";
  await setPrefs(owner, (p) => ({ ...p, timeZone: zone, emailEnabled: true, categories: { ...p.categories, COMMENT: { inApp: true, email: true } }, quietHours: { enabled: true, start: pad(hh - 1), end: pad(hh + 2) } }));
  const t = await task(owner, { title: "Ночью" });
  await comment(member, owner.org, t);
  const n = await H.waitFor(async () => (await list(owner)).data[0], "in-app now");
  const ev = await H.waitFor(async () => { const e = await outboxFor(owner, n.id); return e && e.availableAt > new Date(Date.now() + 30 * 60e3) ? e : null; }, "deferred outbox event");
  const expected = S.quietHoursEnd(new Date().toISOString(), zone, { enabled: true, start: pad(hh - 1), end: pad(hh + 2) });
  assert.equal(ev.availableAt.toISOString(), expected);
  assert.equal(ev.publishedAt, null);
  assert.equal(ev.attempts, 0, "a deferral is not a failed attempt");
  assert.equal((await H.readMails(owner.email, "notification")).length, 0);
});

test("reminders: deadline reminder fires once, replanning is idempotent, completion cancels; all-day 09:00 in recipient zone", async () => {
  const owner = await H.register(base);
  const soon = await task(owner, { title: "Сдать отчёт " + randomUUID().slice(0, 6), dueAt: new Date(Date.now() + 30 * 60e3).toISOString() });
  const reminderOf = (sourceId) => H.scoped(owner.org, owner.user.id, (tx) => tx.scheduledReminder.findMany({ where: { organizationId: owner.org, sourceId } }));
  const fired = await H.waitFor(async () => { const r = await reminderOf(soon.id); return r[0]?.status === "SENT" ? r : null; }, "reminder SENT");
  assert.equal(fired.length, 1);
  assert.equal(fired[0].leadMinutes, 60);
  const notes = await H.waitFor(async () => { const l = (await list(owner)).data.filter((n) => n.kind === "REMINDER"); return l.length ? l : null; }, "reminder notification");
  assert.match(notes[0].title, /Дедлайн задачи «Сдать отчёт/);
  assert.match(notes[0].title, /\(UTC\)/);
  // Unrelated edits trigger replans (task.update outbox) — still exactly one reminder notification.
  const fresh = await H.ok(owner.c, `organizations/${owner.org}/tasks/${soon.id}`);
  await H.ok(owner.c, `organizations/${owner.org}/tasks/${soon.id}`, "PATCH", { description: "Уточнение", version: fresh.version });
  await H.sleep(3500);
  assert.equal((await list(owner)).data.filter((n) => n.kind === "REMINDER").length, 1);
  assert.equal((await reminderOf(soon.id)).length, 1);
  // Later deadline → SCHEDULED; completing the task cancels it before it fires.
  const later = await task(owner, { title: "Позже", dueAt: new Date(Date.now() + 5 * 3600e3).toISOString() });
  const scheduled = await H.waitFor(async () => { const r = await reminderOf(later.id); return r[0]?.status === "SCHEDULED" ? r[0] : null; }, "SCHEDULED");
  assert.equal(scheduled.fireAt.getTime(), new Date(later.dueAt).getTime() - 3600e3);
  const lv = await H.ok(owner.c, `organizations/${owner.org}/tasks/${later.id}`);
  await H.ok(owner.c, `organizations/${owner.org}/tasks/${later.id}`, "PATCH", { status: "DONE", version: lv.version });
  const canceled = await H.waitFor(async () => { const r = await reminderOf(later.id); return r[0]?.status === "CANCELED" ? r[0] : null; }, "CANCELED");
  assert.equal(canceled.reason, "SOURCE_CHANGED");
  // All-day event (Berlin calendar day) for a Tokyo recipient: 09:00 JST on that date.
  await setPrefs(owner, (p) => ({ ...p, timeZone: "Asia/Tokyo" }));
  const ws = await H.ok(owner.c, `organizations/${owner.org}/workspaces`, "POST", { name: "Календарь" }, 201);
  const berlinToday = S.calendarUtcToLocal(new Date().toISOString().replace(/\.\d+Z$/, ".000Z"), "Europe/Berlin").slice(0, 10);
  const day = new Date(Date.parse(berlinToday + "T12:00:00Z") + 86400e3).toISOString().slice(0, 10);
  const next = new Date(Date.parse(day + "T12:00:00Z") + 86400e3).toISOString().slice(0, 10);
  const ev = await H.ok(owner.c, `organizations/${owner.org}/calendar/events`, "POST", {
    workspaceId: ws.id, title: "Выходной", allDay: true, timeZone: "Europe/Berlin",
    startsAt: S.calendarLocalToUtc(day + "T00:00", "Europe/Berlin"), endsAt: S.calendarLocalToUtc(next + "T00:00", "Europe/Berlin"),
  }, 201);
  const r = await H.waitFor(async () => (await reminderOf(ev.id))[0], "all-day reminder");
  assert.equal(r.allDay, true);
  assert.equal(r.fireAt.toISOString(), S.reminderFireAt({ startsAt: S.calendarLocalToUtc(day + "T00:00", "Europe/Berlin"), allDay: true, itemTimeZone: "Europe/Berlin", recipientTimeZone: "Asia/Tokyo", leadMinutes: 15 }));
  assert.equal(r.fireAt.toISOString(), S.calendarLocalToUtc(day + "T09:00", "Asia/Tokyo"));
  // Tenant isolation of reminders: another tenant's context sees none of them (FORCE RLS).
  const foreign = await H.scoped(C.org, C.user.id, (tx) => tx.scheduledReminder.count({ where: { organizationId: owner.org } }));
  assert.equal(foreign, 0);
  assert.equal((await C.c.call(`organizations/${owner.org}/notifications`)).status, 403);
});

test("worker RLS scopes expose only what they need; no tenant context → nothing else is readable", async () => {
  const counts = (scope) => H.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.worker_scope', ${scope}, true)`;
    const [r] = await tx.$queryRaw`SELECT (SELECT count(*) FROM "OutboxEvent")::int AS outbox, (SELECT count(*) FROM "Organization")::int AS orgs,
      (SELECT count(*) FROM "Task")::int AS tasks, (SELECT count(*) FROM "Notification")::int AS notes, (SELECT count(*) FROM "OrganizationInvitation")::int AS invites`;
    return r;
  });
  const d = await counts("outbox-dispatcher");
  assert.ok(d.outbox > 0);
  assert.deepEqual([d.orgs, d.tasks, d.notes, d.invites], [0, 0, 0, 0]);
  const s = await counts("reminder-scheduler");
  assert.ok(s.orgs > 0);
  assert.deepEqual([s.outbox, s.tasks, s.notes, s.invites], [0, 0, 0, 0]);
  const none = await counts("");
  assert.deepEqual([none.outbox, none.orgs, none.tasks, none.notes], [0, 0, 0, 0]);
  // The dispatcher scope cannot INSERT outbox rows (no policy), only claim existing ones.
  await assert.rejects(H.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.worker_scope', 'outbox-dispatcher', true)`;
    await tx.$executeRaw`INSERT INTO "OutboxEvent" (id, "organizationId", "eventType", "resourceId", "resourceVersion", "updatedAt") VALUES (${randomUUID()}::uuid, ${A.org}::uuid, 'x', ${randomUUID()}::uuid, 1, now())`;
  }));
});

test("realtime stream: 401 without session, per-user stream cap, closes after session revocation", async () => {
  const anon = await fetch(base + "/realtime/stream");
  assert.equal(anon.status, 401);
  const x = await H.register(base);
  const s1 = await H.openStream(base, x.c), s2 = await H.openStream(base, x.c);
  assert.deepEqual([s1.status, s2.status], [200, 200]);
  const s3 = await H.openStream(base, x.c);
  assert.equal(s3.status, 429);
  s2.close();
  await H.sleep(300);
  await H.ok(x.c, "auth/logout", "POST", {});
  await H.waitFor(() => s1.events.some((e) => e.event === "session.ended") && s1.ended, "stream closed after logout", 8000);
  s1.close();
});

test("delivery health is visible to OWNER only (content-free), not to MEMBER or another tenant", async () => {
  const d = await H.ok(A.c, `organizations/${A.org}/delivery`);
  assert.ok(d.queue && d.email24h && d.reminders);
  assert.equal(JSON.stringify(d).includes("@"), false);
  assert.equal((await B.c.call(`organizations/${A.org}/delivery`)).status, 403);
  assert.equal((await C.c.call(`organizations/${A.org}/delivery`)).status, 403);
  assert.equal((await B.c.call(`organizations/${A.org}/delivery/${randomUUID()}/retry`, "POST", {})).status, 403);
});
