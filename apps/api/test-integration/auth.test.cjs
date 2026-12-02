const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { readdir, readFile } = require("node:fs/promises");
const { resolve } = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { digest } = require("../dist/modules/auth/auth.security");
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const base = "http://127.0.0.1:4100",
  origin = "http://127.0.0.1:3000";
const fixtures = [];
let server,
  output = "";
before(async () => {
  server = spawn(process.execPath, ["--env-file=../../.env", "dist/main.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      API_PORT: "4100",
      AUTH_RATE_NAMESPACE: "taskflow:test:integration:" + randomUUID(),
      AUTH_MEMBER_READ_LIMIT: "2000",
      AUTH_GLOBAL_IP_LIMIT: "2000",
      AUTH_LOGIN_IP_LIMIT: "100",
      AUTH_REGISTER_IP_LIMIT: "100",
      AUTH_MAIL_IP_LIMIT: "100",
    },
  });
  await new Promise((ok, fail) => {
    const timeout = setTimeout(
      () => fail(new Error("API startup failed: " + output)),
      15000,
    );
    const read = (chunk) => {
      output += chunk;
      if (output.includes("TASKFLOW API ready")) {
        clearTimeout(timeout);
        ok();
      }
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    server.once("exit", () => {
      clearTimeout(timeout);
      fail(new Error(output));
    });
  });
});
after(async () => {
  // Preserve append-only security evidence; deactivate test identities instead of deleting audit.
  for (const email of fixtures) {
    const u = await db.user.findUnique({ where: { email } });
    if (u) {
      await db.session.updateMany({
        where: { userId: u.id },
        data: { revokedAt: new Date() },
      });
      await db.user.update({
        where: { id: u.id },
        data: { deletedAt: new Date() },
      });
    }
  }
  if (server) {
    server.kill("SIGTERM");
    await once(server, "close");
  }
  await db.$disconnect();
});
function client() {
  const jar = new Map();
  return {
    jar,
    async call(path, body, extra = {}) {
      const headers = {
        cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "),
        ...extra,
      };
      if (body !== undefined) {
        const c = await this.call("auth/csrf");
        headers.cookie = [...jar].map(([k, v]) => k + "=" + v).join("; ");
        headers.origin = origin;
        headers["x-csrf-token"] = c.data.token;
        headers["content-type"] = "application/json";
      }
      const response = await fetch(base + "/" + path, {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const value of response.headers.getSetCookie()) {
        const [pair] = value.split(";");
        const at = pair.indexOf("=");
        jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return {
        status: response.status,
        data: await response.json(),
        headers: response.headers,
      };
    },
  };
}
const password = "A calm secure password 2026!";
async function emailToken(email, purpose) {
  const dir = resolve("../../.local/mail");
  const messages = await Promise.all(
    (await readdir(dir))
      .filter((n) => n.endsWith(".json"))
      .map(async (n) => JSON.parse(await readFile(resolve(dir, n), "utf8"))),
  );
  const message = messages
    .filter((m) => m.to === email && m.purpose === purpose)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  assert.ok(message, "real transport message exists");
  return new URLSearchParams(new URL(message.link).hash.slice(1)).get("token");
}
async function signup(verified = true) {
  const c = client(),
    email = randomUUID() + "@example.test";
  fixtures.push(email);
  assert.equal(
    (
      await c.call("auth/register", {
        email,
        displayName: "Security test",
        password,
      })
    ).status,
    202,
  );
  const token = await emailToken(email, "verify");
  const u = await db.user.findUniqueOrThrow({ where: { email } });
  assert.match(u.passwordHash, /^\$argon2id\$/);
  const row = await db.authToken.findUniqueOrThrow({
    where: { tokenHash: digest(token) },
  });
  assert.notEqual(row.tokenHash, token);
  if (verified)
    assert.equal((await c.call("auth/verify-email", { token })).status, 200);
  return { c, email, u, token };
}
async function login(c, email, pw = password) {
  return c.call("auth/login", { email, password: pw });
}
test("register atomically creates owner organization; verification and login are required", async () => {
  const { c, email, u, token } = await signup(false);
  assert.equal((await c.call("auth/me")).status, 401);
  assert.equal((await login(c, email)).status, 401);
  assert.equal((await c.call("auth/verify-email", { token })).status, 200);
  const signed = await login(c, email);
  assert.equal(signed.status, 200);
  assert.match(signed.headers.get("set-cookie"), /HttpOnly/);
  assert.match(signed.headers.get("set-cookie"), /SameSite=Lax/);
  const me = await c.call("auth/me");
  assert.equal(me.status, 200);
  assert.equal(me.data.user.id, u.id);
  assert.equal(me.data.organizations.length, 1);
  assert.equal(me.data.organizations[0].role, "OWNER");
  const org = me.data.organizations[0].organization.id;
  assert.equal((await c.call("organizations/" + org + "/context")).status, 200);
  assert.equal(
    (
      await db.session.findUniqueOrThrow({
        where: { tokenHash: digest(c.jar.get("taskflow_session")) },
      })
    ).userId,
    u.id,
  );
});
test("enumeration-safe duplicate registration and unknown recovery have identical bodies", async () => {
  const { c, email } = await signup();
  const duplicate = await c.call("auth/register", {
    email,
    displayName: "Other",
    password,
  });
  const missing = await c.call("auth/forgot-password", {
    email: randomUUID() + "@example.test",
  });
  assert.equal(duplicate.status, 202);
  assert.equal(missing.status, 202);
  assert.deepEqual(duplicate.data, missing.data);
  assert.equal(await db.user.count({ where: { email } }), 1);
});
test("expired, wrong-purpose and replayed tokens cannot be consumed; concurrent use wins once", async () => {
  const { c, email, u, token } = await signup(false);
  assert.equal(
    (await c.call("auth/reset-password", { token, password })).status,
    400,
  );
  const results = await Promise.all([
    c.call("auth/verify-email", { token }),
    c.call("auth/verify-email", { token }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await c.call("auth/verify-email", { token })).status, 400);
  await c.call("auth/forgot-password", { email });
  const reset = await emailToken(email, "reset");
  await db.authToken.update({
    where: { tokenHash: digest(reset) },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal(
    (await c.call("auth/reset-password", { token: reset, password })).status,
    400,
  );
  assert.equal(
    (
      await db.user.findUniqueOrThrow({ where: { id: u.id } })
    ).passwordHash.startsWith("$argon2id$"),
    true,
  );
});
test("password reset revokes every session, old password fails, new password works", async () => {
  const { c, email } = await signup(),
    other = client();
  await login(c, email);
  await login(other, email);
  const old = c.jar.get("taskflow_session");
  await c.call("auth/forgot-password", { email });
  const token = await emailToken(email, "reset"),
    next = password + " new";
  assert.equal(
    (await c.call("auth/reset-password", { token, password: next })).status,
    200,
  );
  assert.equal((await c.call("auth/me")).status, 401);
  assert.equal((await other.call("auth/me")).status, 401);
  assert.equal((await login(c, email)).status, 401);
  assert.equal((await login(c, email, next)).status, 200);
  assert.notEqual(c.jar.get("taskflow_session"), old);
  assert.equal(
    (await c.call("auth/reset-password", { token, password })).status,
    400,
  );
});
test("rotation invalidates old cookie and CSRF binding; logout and revoke others are enforced", async () => {
  const { c, email } = await signup(),
    other = client();
  await login(c, email);
  await login(other, email);
  const old = c.jar.get("taskflow_session"),
    csrf = await c.call("auth/csrf");
  assert.equal((await c.call("auth/rotate", {})).status, 200);
  assert.notEqual(c.jar.get("taskflow_session"), old);
  const stale = client();
  stale.jar.set("taskflow_session", old);
  assert.equal((await stale.call("auth/me")).status, 401);
  const bad = await fetch(base + "/auth/logout", {
    method: "POST",
    headers: {
      origin,
      "x-csrf-token": csrf.data.token,
      cookie: [...c.jar].map(([k, v]) => k + "=" + v).join("; "),
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(bad.status, 403);
  await c.call("auth/sessions/revoke-others", {});
  assert.equal((await other.call("auth/me")).status, 401);
  assert.equal((await c.call("auth/me")).status, 200);
  await c.call("auth/logout", {});
  assert.equal((await c.call("auth/me")).status, 401);
});
test("session IDOR and foreign organization scope are denied without revealing foreign sessions", async () => {
  const a = await signup(),
    b = await signup();
  await login(a.c, a.email);
  await login(b.c, b.email);
  const bm = await b.c.call("auth/me"),
    am = await a.c.call("auth/me");
  const foreign = bm.data.organizations[0].organization.id;
  assert.equal(
    (await a.c.call("organizations/" + foreign + "/context")).status,
    403,
  );
  const revoke = await a.c.call(
    "auth/sessions/" + bm.data.currentSessionId + "/revoke",
    {},
  );
  assert.equal(revoke.status, 200);
  assert.equal((await b.c.call("auth/me")).status, 200);
  const sessions = await a.c.call("auth/sessions");
  assert.deepEqual(
    sessions.data.sessions.map((s) => s.id),
    [am.data.currentSessionId],
  );
  assert.equal(
    (
      await a.c.call(
        "auth/sessions/" + am.data.currentSessionId + "/revoke",
        {},
      )
    ).status,
    200,
  );
  assert.equal((await a.c.call("auth/me")).status, 401);
});
test("idle/absolute expiry and soft-deleted users invalidate server sessions", async () => {
  const { c, email, u } = await signup();
  await login(c, email);
  const token = () => digest(c.jar.get("taskflow_session"));
  await db.session.update({
    where: { tokenHash: token() },
    data: { lastSeenAt: new Date(Date.now() - 604801000) },
  });
  assert.equal((await c.call("auth/me")).status, 401);
  await login(c, email);
  await db.session.update({
    where: { tokenHash: token() },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal((await c.call("auth/me")).status, 401);
  await login(c, email);
  await db.user.update({
    where: { id: u.id },
    data: { deletedAt: new Date() },
  });
  assert.equal((await c.call("auth/me")).status, 401);
});
test("login Redis rate limiting is real, returns Retry-After, ignores spoofed forwarded IP", async () => {
  const c = client(),
    email = randomUUID() + "@example.test";
  for (let i = 0; i < 10; i++)
    assert.equal((await login(c, email)).status, 401);
  const limited = await c.call(
    "auth/login",
    { email, password },
    { "x-forwarded-for": "203.0.113.99" },
  );
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
});
test("cross-origin, missing CSRF, overposting and huge JSON are rejected", async () => {
  const c = client();
  const csrf = await c.call("auth/csrf");
  const cookie = [...c.jar].map(([k, v]) => k + "=" + v).join("; ");
  for (const h of [
    { origin },
    { origin: "https://evil.example", "x-csrf-token": csrf.data.token },
    { "x-csrf-token": csrf.data.token },
  ]) {
    const res = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { cookie, ...h, "content-type": "application/json" },
      body: JSON.stringify({ email: "test@example.test", password }),
    });
    assert.equal(res.status, 403);
  }
  assert.equal(
    (
      await c.call("auth/register", {
        email: randomUUID() + "@example.test",
        displayName: "Bad",
        password,
        systemRole: "ADMIN",
      })
    ).status,
    400,
  );
  const large = await fetch(base + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "a".repeat(20000) }),
  });
  assert.equal(large.status, 413);
});
test("auth audit persists success/failure and cannot be updated or deleted", async () => {
  const { c, email, u } = await signup();
  await login(c, email);
  const events = await db.authAudit.findMany({ where: { userId: u.id } });
  for (const action of ["auth.register", "auth.verified", "auth.login"])
    assert.ok(events.some((e) => e.action === action));
  const row = events[0];
  await assert.rejects(
    db.authAudit.update({ where: { id: row.id }, data: { action: "tamper" } }),
  );
  await assert.rejects(db.authAudit.delete({ where: { id: row.id } }));
  assert.ok(
    await db.authAudit.count({ where: { action: "auth.login.failed" } }),
  );
});

test("resending verification replaces the previous link", async () => {
  const { c, email, token } = await signup(false);
  assert.equal(
    (await c.call("auth/resend-verification", { email })).status,
    202,
  );
  const next = await emailToken(email, "verify");
  assert.notEqual(next, token);
  assert.equal((await c.call("auth/verify-email", { token })).status, 400);
  assert.equal(
    (await c.call("auth/verify-email", { token: next })).status,
    200,
  );
});
test("suspended HTTP membership is denied by the actual session-derived RLS gate", async () => {
  const { c, email, u } = await signup();
  await login(c, email);
  const me = await c.call("auth/me"),
    organizationId = me.data.organizations[0].organization.id;
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.organization_id',${organizationId},true),set_config('app.user_id',${u.id},true)`;
    await tx.organizationMember.updateMany({
      where: { organizationId, userId: u.id },
      data: { status: "SUSPENDED" },
    });
  });
  assert.equal(
    (await c.call("organizations/" + organizationId + "/context")).status,
    403,
  );
  assert.deepEqual((await c.call("auth/me")).data.organizations, []);
});
