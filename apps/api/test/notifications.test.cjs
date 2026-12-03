// PHASE8 unit tests (no I/O): delivery error codes, email templates, DTO link safety, env bounds,
// dispatcher retry/dead-letter decisions with a fake tenant service and handlers.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { errorCode, DeliveryError } = require("../dist/modules/queues/delivery-support.js");
const { renderNotificationEmail } = require("../dist/modules/notifications/notification.mail.js");
const { notificationDto } = require("../dist/modules/notifications/notifications.service.js");
const { deliveryEnvironment } = require("../dist/config/environment.js");
const { OutboxDispatcher } = require("../dist/modules/queues/outbox-dispatcher.service.js");
const { realtimeMessageSchema } = require("../dist/modules/realtime/realtime.service.js");

test("error codes are short machine codes, never provider messages or addresses", () => {
  assert.equal(errorCode(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9 user@example.test"), { code: "ECONNREFUSED" })), "MAIL_ECONNREFUSED");
  assert.equal(errorCode(new DeliveryError("REDIS_UNAVAILABLE")), "REDIS_UNAVAILABLE");
  assert.equal(errorCode(new TypeError("secret token abc")), "TypeError");
  assert.equal(errorCode(Object.assign(new Error("x"), { code: "550 mailbox user@example.test" })), "Error");
  assert.equal(errorCode("weird"), "UNKNOWN");
});
test("notification email contains only the title, organization and app links", () => {
  const m = renderNotificationEmail({ to: "a@example.test", kind: "COMMENT", title: "Новый комментарий к задаче «X»", organizationName: "Команда", origin: "https://app.example" });
  assert.equal(m.purpose, "notification");
  assert.match(m.subject, /Новый комментарий/);
  assert.match(m.text, /https:\/\/app\.example\/notifications/);
  assert.match(m.text, /\/settings\/notifications/);
  assert.equal(m.link, undefined, "no action/token link");
});
test("notification DTO drops unsafe links and internal fields", () => {
  const base = { id: "1", kind: "SYSTEM", title: "T", readAt: null, archivedAt: null, createdAt: new Date("2026-01-01T00:00:00Z") };
  assert.equal(notificationDto({ ...base, payload: { link: "javascript:alert(1)" } }).link, null);
  assert.equal(notificationDto({ ...base, payload: { link: "/workspace" } }).link, "/workspace");
  assert.deepEqual(Object.keys(notificationDto({ ...base, payload: { secret: "x" } })).sort(), ["archivedAt", "createdAt", "id", "kind", "link", "readAt", "title"]);
});
test("delivery environment has safe defaults and rejects out-of-range values", () => {
  const d = deliveryEnvironment.parse({});
  assert.equal(d.OUTBOX_MAX_ATTEMPTS, 6);
  assert.equal(d.WORKER_HEALTH_PORT, 4010);
  assert.equal(deliveryEnvironment.safeParse({ OUTBOX_POLL_MS: "10" }).success, false);
  assert.equal(deliveryEnvironment.safeParse({ REALTIME_CHANNEL_PREFIX: "bad prefix!" }).success, false);
});
test("realtime messages are content-free by schema (extra fields rejected)", () => {
  const ok = { type: "notification.created", organizationId: "00000000-0000-4000-8000-000000000001", occurredAt: new Date().toISOString() };
  assert.equal(realtimeMessageSchema.safeParse(ok).success, true);
  assert.equal(realtimeMessageSchema.safeParse({ ...ok, title: "secret" }).success, false);
});
function fakeDispatcher(handler, attempts, max = 3) {
  const updates = [];
  const tenant = {
    withWorkerScope: async () => [{ id: "e1", organizationId: "o1", eventType: "x", resourceId: "r", resourceVersion: 1, attempts }],
    withWorkerTenant: async (_org, work) => work({ outboxEvent: { updateMany: async (q) => { updates.push(q); return { count: 1 }; } } }),
  };
  const config = { getOrThrow: (k) => ({ OUTBOX_LEASE_MS: 60000, OUTBOX_BATCH_SIZE: 10, OUTBOX_MAX_ATTEMPTS: max, OUTBOX_BACKOFF_MS: 1000, OUTBOX_BACKOFF_MAX_MS: 8000 })[k] };
  const dead = [];
  const handlers = { handle: handler, onDeadLetter: async (job, code) => dead.push([job.id, code]) };
  return { d: new OutboxDispatcher(tenant, config, handlers), updates, dead };
}
test("dispatcher: success publishes under the lease token; failure schedules exponential backoff", async () => {
  const ok = fakeDispatcher(async () => ({ outcome: "done" }), 1);
  assert.equal(await ok.d.tick(), 1);
  assert.ok(ok.updates[0].data.publishedAt instanceof Date);
  assert.equal(ok.updates[0].where.lockToken.length, 36);
  const fail = fakeDispatcher(async () => { throw new DeliveryError("MAIL_ETIMEDOUT"); }, 2);
  const t0 = Date.now();
  await fail.d.tick();
  const u = fail.updates[0].data;
  assert.equal(u.lastErrorCode, "MAIL_ETIMEDOUT");
  assert.equal(u.publishedAt, undefined);
  const delay = u.availableAt.getTime() - t0;
  assert.ok(delay >= 2000 && delay < 3000, "attempt 2 → 2×base");
  assert.equal(fail.dead.length, 0);
});
test("dispatcher: last attempt dead-letters and notifies the handler; deferral does not burn an attempt", async () => {
  const dl = fakeDispatcher(async () => { throw new DeliveryError("MAIL_ECONNREFUSED"); }, 3, 3);
  await dl.d.tick();
  assert.ok(dl.updates[0].data.deadLetteredAt instanceof Date);
  assert.deepEqual(dl.dead, [["e1", "MAIL_ECONNREFUSED"]]);
  const until = new Date(Date.now() + 3600e3);
  const df = fakeDispatcher(async () => ({ outcome: "deferred", deferUntil: until }), 1);
  await df.d.tick();
  assert.equal(df.updates[0].data.availableAt, until);
  assert.equal(df.updates[0].data.attempts, 0);
});
