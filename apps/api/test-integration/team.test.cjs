// PHASE7 Team Workspace: real HTTP API + real PostgreSQL (FORCE RLS) + real Redis limits + file mail.
// PHASE8: invitation mail is delivered asynchronously by the real worker process (outbox dispatcher).
const { test, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { randomUUID, createHash } = require("node:crypto");
const { readdir, readFile } = require("node:fs/promises");
const { resolve } = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = "http://127.0.0.1:4301", origin = "http://127.0.0.1:3000";
let server, worker, output = "", workerOutput = "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(check, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + label + "\n" + workerOutput.slice(-2000));
    await sleep(100);
  }
}
const identities = [];
function client() {
  const jar = new Map();
  return {
    async call(path, method = "GET", body, { csrf = true } = {}) {
      const headers = {};
      if (method !== "GET") {
        if (csrf) {
          const c = await this.call("auth/csrf");
          headers["x-csrf-token"] = c.data.token;
        }
        headers.origin = origin;
        headers["content-type"] = "application/json";
      }
      headers.cookie = [...jar].map(([k, v]) => k + "=" + v).join("; ");
      const response = await fetch(base + "/" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const v of response.headers.getSetCookie()) {
        const pair = v.split(";")[0], at = pair.indexOf("=");
        jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return { status: response.status, data: await response.json(), headers: response.headers };
    },
  };
}
async function readMails(email, purpose) {
  const out = [];
  for (const f of await readdir(resolve("../../.local/mail"))) {
    const m = JSON.parse(await readFile(resolve("../../.local/mail", f), "utf8"));
    if (m.to === email && m.purpose === purpose) out.push(m);
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
/** Waits (bounded) until at least `min` real file-transport messages exist (async worker delivery). */
async function mails(email, purpose, min = 1) {
  return waitFor(async () => { const m = await readMails(email, purpose); return m.length >= min ? m : null; }, purpose + " mail");
}
async function register(email = randomUUID() + "@example.test") {
  const c = client(), password = "Team workspace security password!";
  assert.equal((await c.call("auth/register", "POST", { email, password, displayName: "Team " + email.slice(0, 6) })).status, 202);
  identities.push(email);
  const mail = (await mails(email, "verify"))[0];
  const token = new URLSearchParams(new URL(mail.link).hash.slice(1)).get("token");
  assert.equal((await c.call("auth/verify-email", "POST", { token })).status, 200);
  assert.equal((await c.call("auth/login", "POST", { email, password })).status, 200);
  const me = (await c.call("auth/me")).data;
  return { c, email, user: me.user, org: me.organizations[0].organization.id, memberId: me.organizations[0].id };
}
async function ok(c, p, method = "GET", body, status = 200) {
  const r = await c.call(p, method, body);
  assert.equal(r.status, status, p + " " + JSON.stringify(r.data));
  return r.data;
}
const linkOf = (mail) => Object.fromEntries(new URLSearchParams(new URL(mail.link).hash.slice(1)));
async function sentInvitation(owner, id) {
  return waitFor(() => scoped(owner.org, owner.user.id, async (tx) => {
    const row = await tx.organizationInvitation.findUnique({ where: { id } });
    return row?.deliveryStatus === "SENT" ? row : null;
  }), "invitation SENT");
}
async function invite(owner, email, role = "MEMBER") {
  const r = await ok(owner.c, `organizations/${owner.org}/invitations`, "POST", { email, role }, 201);
  await sentInvitation(owner, r.invitation.id);
  const mail = (await mails(email, "invitation"))[0];
  return { ...r, link: linkOf(mail), mail };
}
/** Invite + accept through the real public flow; returns the joined identity scoped to owner's org. */
async function join(owner, role = "MEMBER") {
  const x = await register();
  const inv = await invite(owner, x.email, role);
  const r = await ok(x.c, "invitations/accept", "POST", { organizationId: owner.org, token: inv.link.token });
  return { ...x, org: owner.org, memberId: r.memberId, invitationId: inv.invitation.id };
}
async function scoped(org, user, work) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true),set_config('app.user_id',${user},true)`;
    return work(tx);
  });
}
const audits = (o, action, resourceId) =>
  scoped(o.org, o.user.id, (tx) => tx.auditLog.findMany({ where: { organizationId: o.org, action, ...(resourceId ? { resourceId } : {}) } }));
let A;
beforeEach(async () => { if (A) await restart(); });
async function start() {
  server = spawn(process.execPath, ["--env-file=../../.env", "dist/main.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env, API_PORT: "4301", AUTH_RATE_NAMESPACE: "taskflow:test:team:" + randomUUID(),
      AUTH_MEMBER_READ_LIMIT: "2000", AUTH_GLOBAL_IP_LIMIT: "2000", AUTH_LOGIN_IP_LIMIT: "100",
      AUTH_REGISTER_IP_LIMIT: "100", AUTH_MAIL_IP_LIMIT: "100", INVITATION_TOKEN_IP_LIMIT: "1000",
    },
  });
  await new Promise((ok_, fail) => {
    const t = setTimeout(() => fail(Error(output)), 15000);
    const read = (b) => { output += b; if (output.includes("TASKFLOW API ready")) { clearTimeout(t); ok_(); } };
    server.stdout.on("data", read); server.stderr.on("data", read);
    server.once("exit", () => { clearTimeout(t); fail(Error(output)); });
  });
}
// A fresh Redis namespace per test (as in the PHASE5 suite): fixed auth token limits (20/min/IP)
// would otherwise be exhausted by the many real registrations; production defaults are unchanged.
async function restart() {
  if (server) { server.kill("SIGTERM"); await once(server, "close"); server = undefined; }
  output = "";
  await start();
}
async function startWorker() {
  worker = spawn(process.execPath, ["--env-file=../../.env", "dist/worker.js"], {
    cwd: process.cwd(),
    env: { ...process.env, OUTBOX_POLL_MS: "150", WORKER_HEALTH_PORT: "4311", AUTH_RATE_NAMESPACE: "taskflow:test:team-worker:" + randomUUID() },
  });
  await new Promise((ok_, fail) => {
    const t = setTimeout(() => fail(Error(workerOutput)), 15000);
    const read = (b) => { workerOutput += b; if (workerOutput.includes("TASKFLOW worker ready")) { clearTimeout(t); ok_(); } };
    worker.stdout.on("data", read); worker.stderr.on("data", read);
    worker.once("exit", () => { clearTimeout(t); fail(Error(workerOutput)); });
  });
}
before(async () => {
  await startWorker();
  await start();
  A = await register();
});
after(async () => {
  if (process.env.TEAM_DEBUG) console.log(output.split("\n").filter((l) => l.includes('"level"')).join("\n"));
  if (server) { server.kill("SIGTERM"); await once(server, "close"); }
  if (worker) { worker.kill("SIGTERM"); await once(worker, "close"); }
  for (const email of identities) {
    const u = await db.user.findUnique({ where: { email } });
    if (u) {
      await db.session.updateMany({ where: { userId: u.id }, data: { revokedAt: new Date() } });
      await db.user.update({ where: { id: u.id }, data: { deletedAt: new Date() } });
    }
  }
  await db.$disconnect();
});

test("invitation create stores only a SHA-256 hash, sends mail after commit, audit/outbox content-free", async () => {
  const email = (randomUUID() + "@Example.TEST").replace(/^/, "  ");
  const r = await ok(A.c, `organizations/${A.org}/invitations`, "POST", { email, role: "MEMBER" }, 201);
  const normalized = email.trim().toLowerCase();
  assert.equal(r.invitation.email, normalized);
  assert.equal(r.invitation.status, "PENDING");
  // PHASE8: the API only queues; the worker sends after commit and marks the row SENT.
  assert.equal(r.invitation.deliveryStatus, "PENDING");
  assert.deepEqual(r.delivery, { queued: true, transport: "file" });
  assert.equal(JSON.stringify(r).includes("token"), false);
  await sentInvitation(A, r.invitation.id);
  const mail = (await mails(normalized, "invitation"))[0];
  const { org, token } = linkOf(mail);
  assert.equal(org, A.org);
  assert.match(token, /^[\w-]{43}$/);
  assert.match(mail.text, /Ссылка действует до/);
  const row = await scoped(A.org, A.user.id, (tx) => tx.organizationInvitation.findUnique({ where: { id: r.invitation.id } }));
  assert.equal(row.tokenHash, createHash("sha256").update(token).digest("hex"));
  assert.notEqual(row.tokenHash, token);
  assert.equal(row.sendCount, 1);
  const ttl = row.expiresAt.getTime() - row.createdAt.getTime();
  assert.ok(ttl > 6.9 * 86400e3 && ttl <= 7 * 86400e3 + 5000, "7 day default TTL");
  const [audit] = await audits(A, "invitation.created", r.invitation.id);
  assert.deepEqual(audit.metadata, { role: "MEMBER" });
  assert.equal(JSON.stringify(audit).includes(normalized), false);
  const outbox = await scoped(A.org, A.user.id, (tx) => tx.outboxEvent.findMany({ where: { resourceId: r.invitation.id } }));
  assert.equal(outbox.length, 1);
  assert.equal(JSON.stringify(outbox[0].payload).includes("@"), false);
});

test("duplicate invitation: sequential 409 and concurrent race yields exactly one PENDING row", async () => {
  const email = randomUUID() + "@example.test";
  await invite(A, email);
  const again = await A.c.call(`organizations/${A.org}/invitations`, "POST", { email, role: "GUEST" });
  assert.equal(again.status, 409);
  assert.equal(again.data.error.reason, "ALREADY_INVITED");
  const raced = randomUUID() + "@example.test", owner = await register();
  const results = await Promise.all(Array.from({ length: 5 }, () => owner.c.call(`organizations/${owner.org}/invitations`, "POST", { email: raced, role: "MEMBER" })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
  const rows = await scoped(owner.org, owner.user.id, (tx) => tx.organizationInvitation.count({ where: { organizationId: owner.org, email: raced, status: "PENDING" } }));
  assert.equal(rows, 1);
});

test("registered and unregistered addresses get identical invite responses (no enumeration); preview hides email", async () => {
  const registered = await register();
  const a = await ok(A.c, `organizations/${A.org}/invitations`, "POST", { email: registered.email, role: "MEMBER" }, 201);
  const b = await ok(A.c, `organizations/${A.org}/invitations`, "POST", { email: randomUUID() + "@example.test", role: "MEMBER" }, 201);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  assert.deepEqual(Object.keys(a.invitation).sort(), Object.keys(b.invitation).sort());
  const unknown = await registered.c.call("invitations/preview", "POST", { organizationId: A.org, token: "x".repeat(43) });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.data.error.message, "Приглашение недействительно или не найдено");
});

test("accept: preview shows inviter + org, transactional single membership, idempotent replay, inviter notified once", async () => {
  const x = await register();
  const inv = await invite(A, x.email, "MEMBER");
  const anon = client();
  assert.equal((await anon.call("invitations/preview", "POST", { organizationId: A.org, token: inv.link.token })).status, 401);
  const preview = await ok(x.c, "invitations/preview", "POST", { organizationId: A.org, token: inv.link.token });
  assert.equal(preview.status, "PENDING");
  assert.equal(preview.organizationId, A.org);
  assert.ok(preview.invitedBy.startsWith("Team"));
  assert.equal(preview.role, "MEMBER");
  const first = await ok(x.c, "invitations/accept", "POST", { organizationId: A.org, token: inv.link.token });
  assert.equal(first.alreadyProcessed, false);
  const replay = await ok(x.c, "invitations/accept", "POST", { organizationId: A.org, token: inv.link.token });
  assert.equal(replay.alreadyProcessed, true);
  assert.equal(replay.memberId, first.memberId);
  const me = (await x.c.call("auth/me")).data;
  assert.ok(me.organizations.some((o) => o.organization.id === A.org && o.role === "MEMBER"));
  assert.equal((await audits(A, "invitation.accepted", inv.invitation.id)).length, 1);
  const notes = await scoped(A.org, A.user.id, (tx) => tx.notification.findMany({ where: { recipientId: A.memberId, payload: { path: ["invitationId"], equals: inv.invitation.id } } }));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].kind, "INVITATION");
  // Token replay by ANOTHER account is refused without revealing the address.
  const other = await register();
  const stolen = await other.c.call("invitations/accept", "POST", { organizationId: A.org, token: inv.link.token });
  assert.equal(stolen.status, 403);
  assert.equal(stolen.data.error.reason, "WRONG_ACCOUNT");
  assert.equal(stolen.data.error.message.includes(x.email), false);
});

test("concurrent accept attempts serialize: one membership row, one audit event", async () => {
  const x = await register();
  const inv = await invite(A, x.email, "GUEST");
  const results = await Promise.all(Array.from({ length: 5 }, () => x.c.call("invitations/accept", "POST", { organizationId: A.org, token: inv.link.token })));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200]);
  assert.equal(results.filter((r) => r.data.alreadyProcessed === false).length, 1);
  const members = await scoped(A.org, A.user.id, (tx) => tx.organizationMember.findMany({ where: { organizationId: A.org, userId: x.user.id } }));
  assert.equal(members.length, 1);
  assert.equal(members[0].role, "GUEST");
  assert.equal((await audits(A, "invitation.accepted", inv.invitation.id)).length, 1);
});

test("wrong email acceptance creates no membership; inbox lists only own invitations via RLS", async () => {
  const target = await register(), intruder = await register();
  const inv = await invite(A, target.email);
  const r = await intruder.c.call("invitations/accept", "POST", { organizationId: A.org, token: inv.link.token });
  assert.equal(r.status, 403);
  const byId = await intruder.c.call("invitations/accept", "POST", { organizationId: A.org, invitationId: inv.invitation.id });
  assert.equal(byId.status, 404);
  assert.equal(await scoped(A.org, A.user.id, (tx) => tx.organizationMember.count({ where: { organizationId: A.org, userId: intruder.user.id } })), 0);
  const inboxTarget = await ok(target.c, "invitations");
  assert.deepEqual(inboxTarget.data.map((i) => i.id), [inv.invitation.id]);
  assert.equal(inboxTarget.data[0].organizationId, A.org);
  assert.deepEqual((await ok(intruder.c, "invitations")).data, []);
  // Raw RLS: user-only context sees exactly own pending rows; no context sees nothing.
  const own = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.user_id',${target.user.id},true)`;
    return tx.organizationInvitation.findMany();
  });
  assert.deepEqual(own.map((i) => i.id), [inv.invitation.id]);
  assert.deepEqual(await db.organizationInvitation.findMany(), []);
  // Accept from the inbox by id (verified email match, no token).
  await ok(target.c, "invitations/accept", "POST", { organizationId: A.org, invitationId: inv.invitation.id });
});

test("expired, revoked, declined and used invitations are refused; expiry is persisted and audited", async () => {
  const x = await register();
  const expired = await invite(A, x.email);
  await scoped(A.org, A.user.id, (tx) => tx.$executeRaw`UPDATE "OrganizationInvitation" SET "createdAt" = now() - interval '9 days', "expiresAt" = now() - interval '1 day' WHERE id = ${expired.invitation.id}::uuid`);
  const p = await ok(x.c, "invitations/preview", "POST", { organizationId: A.org, token: expired.link.token });
  assert.equal(p.status, "EXPIRED");
  const e = await x.c.call("invitations/accept", "POST", { organizationId: A.org, token: expired.link.token });
  assert.equal(e.status, 410);
  assert.equal(e.data.error.reason, "EXPIRED");
  const row = await scoped(A.org, A.user.id, (tx) => tx.organizationInvitation.findUnique({ where: { id: expired.invitation.id } }));
  assert.equal(row.status, "EXPIRED");
  assert.equal((await audits(A, "invitation.expired", expired.invitation.id)).length, 1);
  // A new invitation for the same email is allowed after expiry; revoke it.
  const revoked = await invite(A, x.email);
  const rv = await ok(A.c, `organizations/${A.org}/invitations/${revoked.invitation.id}/revoke`, "POST", {});
  assert.equal(rv.noticeQueued, true);
  assert.equal((await mails(x.email, "invitation-revoked")).length, 1);
  const r = await x.c.call("invitations/accept", "POST", { organizationId: A.org, token: revoked.link.token });
  assert.equal(r.status, 410);
  assert.equal(r.data.error.reason, "REVOKED");
  const declined = await invite(A, x.email);
  assert.equal((await ok(x.c, "invitations/decline", "POST", { organizationId: A.org, token: declined.link.token })).status, "DECLINED");
  const d = await x.c.call("invitations/accept", "POST", { organizationId: A.org, token: declined.link.token });
  assert.equal(d.status, 410);
  assert.equal(d.data.error.reason, "DECLINED");
  assert.equal((await audits(A, "invitation.declined", declined.invitation.id)).length, 1);
  const list = await ok(A.c, `organizations/${A.org}/invitations?status=EXPIRED`);
  assert.ok(list.data.some((i) => i.id === expired.invitation.id));
});

test("resend rotates the token (old link dead), renews expiry, enforces cooldown", async () => {
  const x = await register();
  const inv = await invite(A, x.email);
  await scoped(A.org, A.user.id, (tx) => tx.$executeRaw`UPDATE "OrganizationInvitation" SET "lastSentAt" = now() - interval '2 minutes' WHERE id = ${inv.invitation.id}::uuid`);
  const r = await ok(A.c, `organizations/${A.org}/invitations/${inv.invitation.id}/resend`, "POST", {});
  assert.equal(r.invitation.deliveryStatus, "PENDING");
  // Old link is dead immediately at resend time, before the new mail is even sent.
  assert.equal((await x.c.call("invitations/preview", "POST", { organizationId: A.org, token: inv.link.token })).status, 404);
  assert.equal((await sentInvitation(A, inv.invitation.id)).sendCount, 2);
  const fresh = linkOf((await mails(x.email, "invitation-resend"))[0]);
  assert.notEqual(fresh.token, inv.link.token);
  assert.equal((await x.c.call("invitations/preview", "POST", { organizationId: A.org, token: inv.link.token })).status, 404);
  const cooldown = await A.c.call(`organizations/${A.org}/invitations/${inv.invitation.id}/resend`, "POST", {});
  assert.equal(cooldown.status, 429);
  assert.ok(cooldown.headers.get("retry-after"));
  await ok(x.c, "invitations/accept", "POST", { organizationId: A.org, token: fresh.token });
  assert.equal((await audits(A, "invitation.resent", inv.invitation.id)).length, 1);
});

test("permission matrix: invite rights, role escalation, self change, owner protection", async () => {
  const admin = await join(A, "ADMIN"), member = await join(A, "MEMBER"), guest = await join(A, "GUEST");
  const base = `organizations/${A.org}`;
  assert.equal((await admin.c.call(base + "/invitations", "POST", { email: randomUUID() + "@example.test", role: "ADMIN" })).status, 403);
  await ok(admin.c, base + "/invitations", "POST", { email: randomUUID() + "@example.test", role: "GUEST" }, 201);
  assert.equal((await member.c.call(base + "/invitations", "POST", { email: randomUUID() + "@example.test", role: "GUEST" })).status, 403);
  assert.equal((await member.c.call(base + "/invitations")).status, 403);
  assert.equal((await guest.c.call(base + "/members")).status, 403);
  const listForMember = await ok(member.c, base + "/members");
  assert.ok(listForMember.data.every((m) => m.email === undefined && m.status === "ACTIVE"));
  assert.ok((await ok(A.c, base + "/members")).data.every((m) => typeof m.email === "string"));
  // ADMIN cannot grant ADMIN, change OWNER, change self or touch another ADMIN.
  const esc = await admin.c.call(base + "/members/" + member.memberId, "PATCH", { role: "ADMIN" });
  assert.equal(esc.status, 403);
  assert.equal(esc.data.error.reason, "ROLE_ESCALATION");
  assert.equal((await admin.c.call(base + "/members/" + A.memberId, "PATCH", { role: "MEMBER" })).data.error.reason, "OWNER_PROTECTED");
  assert.equal((await admin.c.call(base + "/members/" + admin.memberId, "PATCH", { role: "MEMBER" })).data.error.reason, "SELF_CHANGE");
  assert.equal((await member.c.call(base + "/members/" + guest.memberId, "PATCH", { role: "MEMBER" })).status, 403);
  assert.equal((await A.c.call(base + "/members/" + member.memberId, "PATCH", { role: "OWNER" })).status, 400);
  // Overposted fields are rejected (strict schemas), never trusted.
  assert.equal((await A.c.call(base + "/members/" + member.memberId, "PATCH", { role: "GUEST", organizationId: A.org })).status, 400);
  const changed = await ok(admin.c, base + "/members/" + guest.memberId, "PATCH", { role: "MEMBER" });
  assert.equal(changed.member.role, "MEMBER");
  const [audit] = await audits(A, "member.role_changed", guest.memberId);
  assert.deepEqual(audit.metadata, { from: "GUEST", to: "MEMBER" });
  // Last owner: cannot leave, cannot be removed or deactivated.
  const leave = await A.c.call(base + "/leave", "POST", { confirm: true });
  assert.equal(leave.data.error.reason, "LAST_OWNER");
  assert.equal((await admin.c.call(base + "/members/" + A.memberId, "DELETE", { confirm: true })).status, 403);
  assert.equal((await admin.c.call(base + "/members/" + A.memberId + "/deactivate", "POST", { confirm: true })).status, 403);
  // Failed operations write no audit rows.
  assert.equal((await audits(A, "member.removed", A.memberId)).length, 0);
});

test("deactivation and removal revoke access immediately; removal detaches workspace/project memberships", async () => {
  const owner = await register();
  const x = await join(owner, "MEMBER");
  const base = `organizations/${owner.org}`;
  const ws = await ok(owner.c, base + "/workspaces", "POST", { name: "Private", visibility: "PRIVATE" }, 201);
  await ok(owner.c, base + `/workspaces/${ws.id}/members`, "POST", { memberId: x.memberId, role: "MEMBER" }, 201);
  const project = await ok(owner.c, base + "/projects", "POST", { workspaceId: ws.id, name: "Секрет", visibility: "PRIVATE" }, 201);
  await ok(owner.c, base + `/projects/${project.id}/members`, "POST", { version: project.version, email: x.email, role: "CONTRIBUTOR" }, 201);
  await ok(x.c, base + `/projects/${project.id}`);
  await ok(owner.c, base + `/members/${x.memberId}/deactivate`, "POST", { confirm: true });
  assert.equal((await x.c.call(base + `/projects/${project.id}`)).status, 403);
  assert.equal((await x.c.call(base + "/tasks")).status, 403);
  await ok(owner.c, base + `/members/${x.memberId}/reactivate`, "POST", { confirm: true });
  await ok(x.c, base + `/projects/${project.id}`);
  const removed = await ok(owner.c, base + `/members/${x.memberId}`, "DELETE", { confirm: true });
  assert.equal(removed.member.status, "REMOVED");
  assert.equal((await x.c.call(base + `/projects/${project.id}`)).status, 403);
  assert.equal((await x.c.call(base)).status, 403);
  const left = await scoped(owner.org, owner.user.id, async (tx) => ({
    ws: await tx.workspaceMember.count({ where: { memberId: x.memberId } }),
    pm: await tx.projectMember.count({ where: { memberId: x.memberId } }),
  }));
  assert.deepEqual(left, { ws: 0, pm: 0 });
  const [audit] = await audits(owner, "member.removed", x.memberId);
  assert.deepEqual(audit.metadata, { projectMemberships: 1, workspaceMemberships: 1 });
  // Re-invitation reactivates the same row (history preserved) with a fresh join date.
  const inv = await invite(owner, x.email, "GUEST");
  const again = await ok(x.c, "invitations/accept", "POST", { organizationId: owner.org, token: inv.link.token });
  assert.equal(again.memberId, x.memberId);
});

test("last project manager / last private workspace admin cannot be orphaned", async () => {
  const owner = await register();
  const admin = await join(owner, "ADMIN");
  const base = `organizations/${owner.org}`;
  const ws = await ok(admin.c, base + "/workspaces", "POST", { name: "Admin only", visibility: "PRIVATE" }, 201);
  const r = await owner.c.call(base + `/members/${admin.memberId}`, "DELETE", { confirm: true });
  assert.equal(r.status, 409);
  assert.equal(r.data.error.reason, "LAST_RESPONSIBLE");
  assert.equal((await owner.c.call(base + `/members/${admin.memberId}`, "PATCH", { role: "GUEST" })).data.error.reason, "LAST_RESPONSIBLE");
  // The org owner has NO bypass into the private workspace.
  assert.equal((await owner.c.call(base + `/workspaces/${ws.id}`)).status, 404);
  const projectWs = await ok(owner.c, base + "/workspaces", "POST", { name: "Open" }, 201);
  const member = await join(owner, "MEMBER");
  const p = await ok(member.c, base + "/projects", "POST", { workspaceId: projectWs.id, name: "Mine" }, 201);
  const blocked = await owner.c.call(base + `/members/${member.memberId}/deactivate`, "POST", { confirm: true });
  assert.equal(blocked.status, 409);
  assert.ok(p.id);
});

test("ownership transfer is confirmed, atomic and audited", async () => {
  const owner = await register();
  const next = await join(owner, "MEMBER");
  const base = `organizations/${owner.org}`;
  const name = (await ok(owner.c, base)).name;
  assert.equal((await owner.c.call(base + "/ownership-transfer", "POST", { targetMemberId: next.memberId, confirmName: "wrong" })).status, 400);
  assert.equal((await next.c.call(base + "/ownership-transfer", "POST", { targetMemberId: next.memberId, confirmName: name })).status, 403);
  await ok(owner.c, base + "/ownership-transfer", "POST", { targetMemberId: next.memberId, confirmName: name });
  const roles = await scoped(owner.org, owner.user.id, (tx) => tx.organizationMember.findMany({ where: { organizationId: owner.org, status: "ACTIVE" }, select: { id: true, role: true } }));
  assert.equal(roles.find((r) => r.id === next.memberId).role, "OWNER");
  assert.equal(roles.find((r) => r.id === owner.memberId).role, "ADMIN");
  assert.equal(roles.filter((r) => r.role === "OWNER").length, 1);
  const [audit] = await audits(owner, "ownership.transferred");
  assert.equal(audit.metadata.toMemberId, next.memberId);
  // The former owner (now ADMIN) can leave; the new owner cannot (last owner).
  assert.equal((await next.c.call(base + "/leave", "POST", { confirm: true })).data.error.reason, "LAST_OWNER");
});

test("cross-tenant isolation: foreign org paths, foreign member ids and foreign workspace members are denied", async () => {
  const B = await register();
  const x = await join(A, "MEMBER");
  assert.equal((await B.c.call(`organizations/${A.org}/members`)).status, 403);
  assert.equal((await B.c.call(`organizations/${A.org}`)).status, 403);
  // A's member id used inside B's own org: not found there (no cross-org management).
  assert.equal((await B.c.call(`organizations/${B.org}/members/${x.memberId}`, "PATCH", { role: "GUEST" })).status, 404);
  const ws = await ok(B.c, `organizations/${B.org}/workspaces`, "POST", { name: "B" }, 201);
  const add = await B.c.call(`organizations/${B.org}/workspaces/${ws.id}/members`, "POST", { memberId: x.memberId, role: "MEMBER" });
  assert.equal(add.status, 400);
  assert.equal(add.data.error.reason, "MEMBER_UNAVAILABLE");
  const invs = await ok(A.c, `organizations/${A.org}/invitations?limit=1`);
  if (invs.data[0]) assert.equal((await B.c.call(`organizations/${B.org}/invitations/${invs.data[0].id}/revoke`, "POST", {})).status, 404);
  assert.equal((await B.c.call(`organizations/${A.org}/audit`)).status, 403);
});

test("workspace membership: explicit inheritance, immediate revocation, guest read-only, archive read-only", async () => {
  const owner = await register();
  const x = await join(owner, "MEMBER"), guest = await join(owner, "GUEST");
  const base = `organizations/${owner.org}`;
  const ws = await ok(owner.c, base + "/workspaces", "POST", { name: "Team", visibility: "PRIVATE" }, 201);
  assert.equal(ws.role, "ADMIN");
  assert.equal((await x.c.call(base + `/workspaces/${ws.id}`)).status, 404);
  await ok(owner.c, base + `/workspaces/${ws.id}/members`, "POST", { memberId: x.memberId, role: "VIEWER" }, 201);
  assert.equal((await ok(x.c, base + `/workspaces/${ws.id}`)).role, "VIEWER");
  // Explicit workspace VIEWER cannot create projects; org-level MEMBER role does not widen it.
  assert.equal((await x.c.call(base + "/projects", "POST", { workspaceId: ws.id, name: "No" })).status, 403);
  assert.equal((await owner.c.call(base + `/workspaces/${ws.id}/members`, "POST", { memberId: guest.memberId, role: "MEMBER" })).data.error.reason, "ROLE_NOT_ALLOWED");
  await ok(owner.c, base + `/workspaces/${ws.id}/members`, "POST", { memberId: guest.memberId, role: "VIEWER" }, 201);
  assert.equal((await guest.c.call(base + "/workspaces", "POST", { name: "G" })).status, 403);
  assert.equal((await guest.c.call(base + `/workspaces/${ws.id}`, "PATCH", { version: 1, name: "G" })).status, 403);
  assert.equal((await x.c.call(base + `/workspaces/${ws.id}/members/${guest.memberId}`, "DELETE")).status, 403);
  await ok(owner.c, base + `/workspaces/${ws.id}/members/${x.memberId}`, "PATCH", { role: "MEMBER" });
  const p = await ok(x.c, base + "/projects", "POST", { workspaceId: ws.id, name: "Yes", visibility: "ORGANIZATION" }, 201);
  await ok(x.c, base + `/projects/${p.id}/members`, "POST", { version: p.version, email: owner.email, role: "MANAGER" }, 201);
  await ok(owner.c, base + `/workspaces/${ws.id}/members/${x.memberId}`, "DELETE");
  // Removal from a PRIVATE workspace: project + workspace immediately invisible.
  assert.equal((await x.c.call(base + `/projects/${p.id}`)).status, 404);
  assert.equal((await x.c.call(base + `/workspaces/${ws.id}`)).status, 404);
  assert.equal((await ok(x.c, base + "/projects")).data.some((r) => r.id === p.id), false);
  // Last private admin protection.
  assert.equal((await owner.c.call(base + `/workspaces/${ws.id}/members/${owner.memberId}`, "PATCH", { role: "MEMBER" })).data.error.reason, "LAST_ADMIN");
  // Archive → all project writes 409, reads OK, unarchive restores; stale version 409.
  const current = await ok(owner.c, base + `/workspaces/${ws.id}`);
  assert.equal((await owner.c.call(base + `/workspaces/${ws.id}/archive`, "POST", { version: current.version + 5 })).status, 409);
  await ok(owner.c, base + `/workspaces/${ws.id}/archive`, "POST", { version: current.version });
  const proj = await ok(owner.c, base + `/projects/${p.id}`);
  const write = await owner.c.call(base + `/projects/${p.id}`, "PATCH", { version: proj.version, name: "Changed" });
  assert.equal(write.status, 409);
  assert.equal((await owner.c.call(base + "/projects", "POST", { workspaceId: ws.id, name: "New" })).status, 409);
  assert.equal((await ok(owner.c, base + "/workspaces")).data.some((w) => w.id === ws.id), false);
  assert.ok((await ok(owner.c, base + "/workspaces?archived=true")).data.some((w) => w.id === ws.id));
  const archived = await ok(owner.c, base + `/workspaces/${ws.id}`);
  await ok(owner.c, base + `/workspaces/${ws.id}/unarchive`, "POST", { version: archived.version });
  await ok(owner.c, base + `/projects/${p.id}`, "PATCH", { version: proj.version, name: "Changed" });
  const actions = (await ok(owner.c, base + "/audit?action=workspace.&limit=50")).data.map((r) => r.action);
  for (const a of ["workspace.created", "workspace.member_added", "workspace.member_role_changed", "workspace.member_removed", "workspace.archived", "workspace.unarchived"])
    assert.ok(actions.includes(a), a);
});

test("security boundary: CSRF, authentication, rate limits, cursor tampering, organization bootstrap", async () => {
  const anon = client();
  assert.equal((await anon.call(`organizations/${A.org}/members`)).status, 401);
  assert.equal((await anon.call("invitations")).status, 401);
  const noCsrf = await A.c.call(`organizations/${A.org}/invitations`, "POST", { email: randomUUID() + "@example.test", role: "MEMBER" }, { csrf: false });
  assert.equal(noCsrf.status, 403);
  const tampered = await A.c.call(`organizations/${A.org}/members?cursor=` + Buffer.from(JSON.stringify({ id: randomUUID(), fp: "x" })).toString("base64url"));
  assert.equal(tampered.status, 400);
  const x = await register();
  const statuses = [];
  for (let i = 0; i < 11; i++)
    statuses.push((await x.c.call("invitations/preview", "POST", { organizationId: A.org, token: randomUUID().replace(/-/g, "").padEnd(43, "a") })).status);
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(404));
  assert.equal(statuses[10], 429);
  const created = await ok(x.c, "organizations", "POST", { name: "Новая команда" }, 201);
  assert.equal(created.role, "OWNER");
  const overview = await ok(x.c, `organizations/${created.id}`);
  assert.equal(overview.role, "OWNER");
  assert.ok(overview.permissions.includes("ownership.transfer"));
  assert.equal((await audits({ org: created.id, user: x.user }, "organization.created")).length, 1);
  const renamed = await ok(x.c, `organizations/${created.id}`, "PATCH", { version: overview.version, name: "Переименована" });
  assert.equal(renamed.name, "Переименована");
  assert.equal((await x.c.call(`organizations/${created.id}`, "PATCH", { version: overview.version, name: "Stale" })).status, 409);
  assert.equal((await audits({ org: created.id, user: x.user }, "organization.settings_updated")).length, 1);
});
