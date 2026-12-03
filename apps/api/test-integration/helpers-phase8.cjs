// PHASE8 shared integration helpers: real API + real worker processes, real PostgreSQL/Redis/file mail.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { readdir, readFile } = require("node:fs/promises");
const { resolve } = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const origin = "http://127.0.0.1:3000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logs = { api: "", workers: "" };
async function waitFor(check, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + label + "\n" + logs.workers.slice(-3000));
    await sleep(100);
  }
}
function client(base) {
  const jar = new Map();
  return {
    cookie: () => [...jar].map(([k, v]) => k + "=" + v).join("; "),
    async call(path, method = "GET", body, { csrf = true } = {}) {
      const headers = {};
      if (method !== "GET") {
        if (csrf) headers["x-csrf-token"] = (await this.call("auth/csrf")).data.token;
        headers.origin = origin;
        headers["content-type"] = "application/json";
      }
      headers.cookie = this.cookie();
      const response = await fetch(base + "/" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const v of response.headers.getSetCookie()) {
        const pair = v.split(";")[0], at = pair.indexOf("=");
        jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      return { status: response.status, data, headers: response.headers };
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
async function mails(email, purpose, min = 1) {
  return waitFor(async () => { const m = await readMails(email, purpose); return m.length >= min ? m : null; }, purpose + " mail");
}
const linkOf = (mail) => Object.fromEntries(new URLSearchParams(new URL(mail.link).hash.slice(1)));
function spawnProcess(entry, env, readyText, key) {
  const child = spawn(process.execPath, ["--env-file=../../.env", entry], { cwd: process.cwd(), env: { ...process.env, ...env } });
  return new Promise((ok, fail) => {
    let out = "";
    const t = setTimeout(() => fail(Error(out)), 20000);
    const read = (b) => { out += b; logs[key] += b; if (out.includes(readyText)) { clearTimeout(t); ok(child); } };
    child.stdout.on("data", read); child.stderr.on("data", read);
    child.once("exit", () => { clearTimeout(t); fail(Error(out)); });
  });
}
const startApi = (port, env = {}) => spawnProcess("dist/main.js", {
  API_PORT: String(port), AUTH_RATE_NAMESPACE: "taskflow:test:p8:" + randomUUID(),
  AUTH_MEMBER_READ_LIMIT: "2000", AUTH_GLOBAL_IP_LIMIT: "2000", AUTH_LOGIN_IP_LIMIT: "100",
  AUTH_REGISTER_IP_LIMIT: "100", AUTH_MAIL_IP_LIMIT: "100", INVITATION_TOKEN_IP_LIMIT: "1000",
  REALTIME_REVALIDATE_MS: "1000", ...env,
}, "TASKFLOW API ready", "api");
const startWorker = (healthPort, env = {}) => spawnProcess("dist/worker.js", {
  OUTBOX_POLL_MS: "150", REMINDER_TICK_MS: "2000", WORKER_HEALTH_PORT: String(healthPort),
  OUTBOX_BACKOFF_MS: "200", OUTBOX_BACKOFF_MAX_MS: "1000",
  AUTH_RATE_NAMESPACE: "taskflow:test:p8w:" + randomUUID(), ...env,
}, "TASKFLOW worker ready", "workers");
async function stop(child) {
  if (child && child.exitCode === null) { child.kill("SIGTERM"); await once(child, "close"); }
}
const identities = [];
async function register(base, email = randomUUID() + "@example.test") {
  const c = client(base), password = "Notification center security password!";
  assert.equal((await c.call("auth/register", "POST", { email, password, displayName: "P8 " + email.slice(0, 6) })).status, 202);
  identities.push(email);
  const mail = (await mails(email, "verify"))[0];
  const token = new URLSearchParams(new URL(mail.link).hash.slice(1)).get("token");
  assert.equal((await c.call("auth/verify-email", "POST", { token })).status, 200);
  assert.equal((await c.call("auth/login", "POST", { email, password })).status, 200);
  const me = (await c.call("auth/me")).data;
  return { c, email, password, user: me.user, org: me.organizations[0].organization.id, memberId: me.organizations[0].id };
}
async function ok(c, p, method = "GET", body, status = 200) {
  const r = await c.call(p, method, body);
  assert.equal(r.status, status, p + " " + JSON.stringify(r.data));
  return r.data;
}
async function scoped(org, user, work) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true),set_config('app.user_id',${user},true)`;
    return work(tx);
  });
}
/** Invite + accept through the real public flow (mail delivered by the running worker). */
async function join(base, owner, role = "MEMBER") {
  const x = await register(base);
  const inv = await ok(owner.c, `organizations/${owner.org}/invitations`, "POST", { email: x.email, role }, 201);
  const mail = (await mails(x.email, "invitation"))[0];
  const r = await ok(x.c, "invitations/accept", "POST", { organizationId: owner.org, token: linkOf(mail).token });
  return { ...x, org: owner.org, memberId: r.memberId, invitationId: inv.invitation.id };
}
/** Minimal SSE reader over fetch (same wire format the browser EventSource consumes). */
async function openStream(base, c) {
  const controller = new AbortController();
  const res = await fetch(base + "/realtime/stream", { headers: { cookie: c.cookie() }, signal: controller.signal });
  const events = [];
  let ended = false;
  const done = (async () => {
    if (!res.body) return;
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { value, done: finished } = await reader.read();
        if (finished) break;
        buffer += dec.decode(value, { stream: true });
        for (let i = buffer.indexOf("\n\n"); i >= 0; i = buffer.indexOf("\n\n")) {
          const chunk = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const event = /^event: (.+)$/m.exec(chunk)?.[1];
          const data = /^data: (.+)$/m.exec(chunk)?.[1];
          if (event) events.push({ event, data: data ? JSON.parse(data) : null });
        }
      }
    } catch { /* aborted */ }
    ended = true;
  })();
  return { status: res.status, events, close: () => controller.abort(), done, get ended() { return ended; } };
}
async function cleanup() {
  for (const email of identities) {
    const u = await db.user.findUnique({ where: { email } });
    if (u) {
      await db.session.updateMany({ where: { userId: u.id }, data: { revokedAt: new Date() } });
      await db.user.update({ where: { id: u.id }, data: { deletedAt: new Date() } });
    }
  }
  await db.$disconnect();
}
module.exports = { db, sleep, waitFor, client, readMails, mails, linkOf, startApi, startWorker, stop, register, ok, scoped, join, openStream, cleanup, logs };
