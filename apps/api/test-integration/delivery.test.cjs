// PHASE8 background delivery reliability: real SMTP connection failures (closed port), retry with
// exponential backoff, dead-letter + audited manual retry, Redis outage, crashed-worker lease expiry,
// and two concurrent workers (no duplicate sends). Real API/worker processes, PostgreSQL, Redis.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const H = require("./helpers-phase8.cjs");
const base = "http://127.0.0.1:4331";
let api, A;
const failing = { MAIL_TRANSPORT: "smtp", SMTP_URL: "smtp://127.0.0.1:9", OUTBOX_MAX_ATTEMPTS: "3" };
const inv = (id) => H.scoped(A.org, A.user.id, (tx) => tx.organizationInvitation.findUnique({ where: { id } }));
const eventOf = (id) => H.scoped(A.org, A.user.id, (tx) => tx.outboxEvent.findFirst({ where: { organizationId: A.org, resourceId: id, eventType: "invitation.created" } }));
async function invite(email = randomUUID() + "@example.test") {
  const r = await H.ok(A.c, `organizations/${A.org}/invitations`, "POST", { email, role: "MEMBER" }, 201);
  return { id: r.invitation.id, email };
}
before(async () => {
  api = await H.startApi(4331);
  A = await H.register(base);
});
after(async () => {
  await H.stop(api);
  await H.cleanup();
});

test("SMTP failure → exponential backoff retries → dead letter; admin sees it; audited retry delivers after recovery", async () => {
  const bad = await H.startWorker(4332, failing);
  const started = Date.now();
  const x = await invite();
  const dead = await H.waitFor(async () => { const e = await eventOf(x.id); return e?.deadLetteredAt ? e : null; }, "dead letter", 30000);
  assert.equal(dead.attempts, 3);
  assert.equal(dead.publishedAt, null);
  assert.match(dead.lastErrorCode, /^MAIL_[A-Z]+/);
  assert.ok(Date.now() - started >= 200 + 400, "backoff 200ms → 400ms between attempts");
  assert.equal((await inv(x.id)).deliveryStatus, "FAILED");
  const ledger = await H.scoped(A.org, A.user.id, (tx) => tx.notificationDelivery.findFirst({ where: { organizationId: A.org, invitationId: x.id } }));
  assert.equal(ledger.status, "FAILED");
  assert.equal(ledger.attempts, 3);
  assert.equal((await H.readMails(x.email, "invitation")).length, 0);
  // Structured worker logs are content-free (no address / link / token).
  assert.equal(H.logs.workers.includes(x.email), false);
  assert.equal(/token=|#org=/.test(H.logs.workers), false);
  await H.stop(bad);
  const health = await H.ok(A.c, `organizations/${A.org}/delivery`);
  const listed = health.deadLetters.find((d) => d.id === dead.id);
  assert.ok(listed);
  assert.deepEqual(Object.keys(listed).sort(), ["attempts", "createdAt", "deadLetteredAt", "eventType", "id", "lastErrorCode"]);
  assert.ok(health.queue.deadLettered >= 1);
  assert.equal(health.canRetry, true);
  // Recovery: manual retry (audited) with a healthy worker → delivered exactly once, link works.
  const good = await H.startWorker(4332);
  assert.equal((await H.ok(A.c, `organizations/${A.org}/delivery/${dead.id}/retry`, "POST", {})).requeued, true);
  assert.equal((await A.c.call(`organizations/${A.org}/delivery/${dead.id}/retry`, "POST", {})).status, 404, "not dead anymore");
  const [mail] = await H.mails(x.email, "invitation");
  await H.waitFor(async () => (await inv(x.id)).deliveryStatus === "SENT", "SENT after retry");
  const x2 = await H.register(base, x.email);
  const preview = await x2.c.call("invitations/preview", "POST", { organizationId: A.org, token: H.linkOf(mail).token });
  assert.equal(preview.status, 200);
  const audit = await H.scoped(A.org, A.user.id, (tx) => tx.auditLog.count({ where: { organizationId: A.org, action: "outbox.retried", resourceId: dead.id } }));
  assert.equal(audit, 1);
  await H.stop(good);
});

test("Redis unavailable: the dispatcher keeps delivering invitation mail from PostgreSQL; health reports redis down", async () => {
  const w = await H.startWorker(4333, { REDIS_URL: "redis://127.0.0.1:6390" });
  const x = await invite();
  await H.mails(x.email, "invitation");
  await H.waitFor(async () => (await inv(x.id)).deliveryStatus === "SENT", "SENT without Redis");
  const health = await (await fetch("http://127.0.0.1:4333/health")).json();
  assert.equal(health.status, "ok");
  assert.equal(health.redis, "down");
  await H.stop(w);
});

test("crashed worker lease: a held lease blocks re-claim until it expires, then the event is re-claimed once", async () => {
  const held = await invite(), expired = await invite();
  await H.scoped(A.org, A.user.id, async (tx) => {
    await tx.outboxEvent.updateMany({ where: { organizationId: A.org, resourceId: held.id }, data: { lockedUntil: new Date(Date.now() + 4000), lockToken: randomUUID(), attempts: 1 } });
    await tx.outboxEvent.updateMany({ where: { organizationId: A.org, resourceId: expired.id }, data: { lockedUntil: new Date(Date.now() - 1000), lockToken: randomUUID(), attempts: 1 } });
  });
  const w = await H.startWorker(4334);
  await H.mails(expired.email, "invitation");
  assert.equal((await H.readMails(held.email, "invitation")).length, 0, "lease still held");
  await H.mails(held.email, "invitation");
  const e = await eventOf(held.id);
  assert.equal(e.attempts, 2);
  assert.ok(e.publishedAt);
  await H.stop(w);
});

test("two concurrent workers (SKIP LOCKED + delivery ledger): every invitation is mailed exactly once", async () => {
  const w1 = await H.startWorker(4335), w2 = await H.startWorker(4336);
  const sent = await Promise.all(Array.from({ length: 8 }, () => invite()));
  for (const x of sent) await H.waitFor(async () => (await inv(x.id)).deliveryStatus === "SENT", "SENT " + x.email);
  await H.sleep(800);
  for (const x of sent) {
    assert.equal((await H.readMails(x.email, "invitation")).length, 1, "exactly one mail");
    assert.equal((await inv(x.id)).sendCount, 1);
  }
  await H.stop(w1);
  await H.stop(w2);
});
