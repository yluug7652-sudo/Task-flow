const { test, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { readdir, readFile } = require("node:fs/promises");
const { resolve } = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const base = "http://127.0.0.1:4400",
  origin = "http://127.0.0.1:3000";
let server,
  output = "",
  a;
const identities = [];
function client() {
  const jar = new Map();
  return {
    async call(path, method = "GET", body, extra = {}) {
      const headers = { ...extra };
      if (method !== "GET") {
        const c = await this.call("auth/csrf");
        headers.origin = origin;
        headers["x-csrf-token"] = c.data.token;
        headers["content-type"] = "application/json";
      }
      headers.cookie = [...jar].map(([k, v]) => k + "=" + v).join("; ");
      const response = await fetch(base + "/" + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const v of response.headers.getSetCookie()) {
        const pair = v.split(";")[0],
          at = pair.indexOf("=");
        jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return { status: response.status, data: await response.json() };
    },
  };
}
async function signup() {
  const c = client(),
    email = randomUUID() + "@example.test",
    password = "Project engine security password!";
  assert.equal(
    (
      await c.call("auth/register", "POST", {
        email,
        password,
        displayName: "Project test",
      })
    ).status,
    202,
  );
  identities.push(email);
  let mail;
  for (const f of await readdir(resolve("../../.local/mail"))) {
    const m = JSON.parse(
      await readFile(resolve("../../.local/mail", f), "utf8"),
    );
    if (m.to === email && m.purpose === "verify") mail = m;
  }
  assert.ok(mail);
  const token = new URLSearchParams(new URL(mail.link).hash.slice(1)).get(
    "token",
  );
  assert.equal(
    (await c.call("auth/verify-email", "POST", { token })).status,
    200,
  );
  assert.equal(
    (await c.call("auth/login", "POST", { email, password })).status,
    200,
  );
  const me = (await c.call("auth/me")).data;
  return {
    c,
    email,
    user: me.user,
    org: me.organizations[0].organization.id,
    memberId: me.organizations[0].id,
  };
}
async function scoped(org, user, work) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true),set_config('app.user_id',${user},true)`;
    return work(tx);
  });
}
const root = (x = a) => `organizations/${x.org}`;
const path = (p) => root() + "/projects/" + p.id;
const taskPath = (t) => root() + "/tasks/" + t.id;
async function ok(p, method = "GET", body, status = 200, c = a.c) {
  const r = await c.call(p, method, body);
  assert.equal(r.status, status, JSON.stringify(r.data));
  return r.data;
}
async function project(fields = {}) {
  const w = await ok(
    root() + "/workspaces",
    "POST",
    { name: "Workspace" },
    201,
  );
  return ok(
    root() + "/projects",
    "POST",
    { workspaceId: w.id, name: "Проект", ...fields },
    201,
  );
}
async function current(p) {
  return ok(path(p));
}
async function board(p) {
  return ok(path(p) + "/board");
}
async function addTask(p, title = "Task") {
  p = await current(p);
  return ok(path(p) + "/tasks", "POST", { version: p.version, title }, 201);
}
async function peer(role = "MEMBER") {
  const x = await signup();
  x.org = a.org;
  x.memberId = (
    await scoped(a.org, a.user.id, (tx) =>
      tx.organizationMember.create({
        data: { organizationId: a.org, userId: x.user.id, role },
      }),
    )
  ).id;
  return x;
}
async function addMember(p, x, role = "CONTRIBUTOR") {
  p = await current(p);
  return ok(
    path(p) + "/members",
    "POST",
    { version: p.version, email: x.email, role },
    201,
  );
}
beforeEach(async () => {
  server = spawn(process.execPath, ["--env-file=../../.env", "dist/main.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      API_PORT: "4400",
      AUTH_RATE_NAMESPACE: "taskflow:test:calendar:" + randomUUID(),
      AUTH_MEMBER_READ_LIMIT: "2000",
      AUTH_GLOBAL_IP_LIMIT: "2000",
      AUTH_LOGIN_IP_LIMIT: "100",
      AUTH_REGISTER_IP_LIMIT: "100",
      AUTH_MAIL_IP_LIMIT: "100",
    },
  });
  await new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error(output)), 15000);
    const read = (b) => {
      output += b;
      if (output.includes("TASKFLOW API ready")) {
        clearTimeout(timeout);
        ok();
      }
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    server.once("exit", () => {
      clearTimeout(timeout);
      fail(Error(output));
    });
  });
  a = await signup();
});
afterEach(async () => {
  if (server) {
    server.kill("SIGTERM");
    await once(server, "close");
    server = undefined;
  }
  output = "";
});
after(async () => {
  for (const email of identities) {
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
  await db.$disconnect();
});
const cal = () => root() + "/calendar";
const range = (
  from = "2026-03-01T00:00:00.000Z",
  to = "2026-04-01T00:00:00.000Z",
  extra = {},
) =>
  cal() +
  "/items?" +
  new URLSearchParams({ from, to, timeZone: "Europe/Berlin", ...extra });
async function workspace(fields = {}) {
  const w = await ok(root() + "/workspaces", "POST", { name: "Calendar" }, 201);
  if (fields.visibility === "PRIVATE")
    await scoped(a.org, a.user.id, (tx) =>
      tx.workspace.update({
        where: { id: w.id },
        data: { visibility: "PRIVATE" },
      }),
    );
  return w;
}
async function event(fields = {}) {
  const w = fields.workspaceId ? null : await workspace();
  return ok(
    cal() + "/events",
    "POST",
    {
      workspaceId: w?.id,
      title: "Calendar event",
      startsAt: "2026-03-10T09:00:00.000Z",
      endsAt: "2026-03-10T10:00:00.000Z",
      timeZone: "Europe/Berlin",
      ...fields,
    },
    201,
  );
}
async function change(e, fields, method = "PATCH") {
  await ok(cal() + "/events/" + e.id, method, {
    version: e.version,
    scope: "SERIES",
    ...fields,
  });
  return { ...e, ...fields, version: e.version + 1 };
}
async function task(fields = {}) {
  return ok(
    root() + "/tasks",
    "POST",
    { title: "Deadline", dueAt: "2026-03-10T09:00:00.000Z", ...fields },
    201,
  );
}
test("calendar persists real events, project and standalone deadlines, and actor timezone", async () => {
  const e = await event(),
    t = await task(),
    p = await project(),
    pt = await addTask(p);
  await ok(cal() + "/tasks/" + pt.task.id, "PATCH", {
    version: pt.task.version,
    scope: "SERIES",
    startsAt: "2026-03-11T09:00:00.000Z",
    timeZone: "Asia/Tokyo",
  });
  await ok(cal() + "/preferences", "PATCH", { timeZone: "America/New_York" });
  assert.deepEqual(await ok(cal() + "/preferences"), {
    timeZone: "America/New_York",
  });
  const items = (await ok(range())).data;
  assert.equal(items.length, 3);
  assert.equal(items.find((i) => i.id === e.id).source, "EVENT");
  assert.equal(items.find((i) => i.id === t.id).source, "TASK");
  assert.equal(items.find((i) => i.id === pt.task.id).timeZone, "Asia/Tokyo");
  assert.equal(
    items.find((i) => i.id === pt.task.id).workspaceId,
    p.workspaceId,
  );
  const persisted = await scoped(a.org, a.user.id, (tx) =>
    tx.calendarEvent.findFirst({ where: { id: e.id } }),
  );
  assert.equal(persisted.title, e.title);
  assert.equal(persisted.startsAt.toISOString(), e.startsAt);
  const own = await db.userSettings.findUnique({
    where: { userId: a.user.id },
  });
  assert.equal(own.timeZone, "America/New_York");
});
test("event recurrence moves in and out of windows; skips and series edits clear overrides atomically", async () => {
  let e = await event({
    recurrence: { frequency: "DAILY", interval: 1, count: 4 },
  });
  assert.equal((await ok(range())).data.length, 4);
  e = await change(e, {
    scope: "OCCURRENCE",
    occurrenceStartAt: "2026-03-11T09:00:00.000Z",
    startsAt: "2026-04-05T09:00:00.000Z",
    endsAt: "2026-04-05T10:00:00.000Z",
    title: "Moved occurrence",
  });
  const old = (await ok(range())).data;
  assert.equal(old.length, 3);
  assert.ok(!old.some((i) => i.originalStartAt === "2026-03-11T09:00:00.000Z"));
  const moved = (
    await ok(range("2026-04-01T00:00:00Z", "2026-04-10T00:00:00Z"))
  ).data;
  assert.equal(moved.length, 1);
  assert.equal(moved[0].title, "Moved occurrence");
  assert.equal(moved[0].originalStartAt, "2026-03-11T09:00:00.000Z");
  assert.equal(moved[0].isException, true);
  assert.equal(moved[0].timeZone, "Europe/Berlin");
  e = await change(
    e,
    { scope: "OCCURRENCE", occurrenceStartAt: "2026-03-12T09:00:00.000Z" },
    "DELETE",
  );
  assert.equal((await ok(range())).data.length, 2);
  e = await change(e, {
    startsAt: "2026-03-10T11:00:00.000Z",
    endsAt: "2026-03-10T12:00:00.000Z",
  });
  assert.equal((await ok(range())).data.length, 4);
  assert.equal(
    (await ok(range("2026-04-01T00:00:00Z", "2026-04-10T00:00:00Z"))).data
      .length,
    0,
  );
  assert.equal(
    await scoped(a.org, a.user.id, (tx) => tx.calendarException.count()),
    0,
  );
  await change(e, {}, "DELETE");
  assert.equal((await ok(range())).data.length, 0);
});
test("occurrence membership, merged schedule and all-day local-midnight validation reject bad edits without writes", async () => {
  const e = await event({
    recurrence: { frequency: "WEEKLY", interval: 1, byWeekday: [2], count: 4 },
  });
  for (const body of [
    {
      scope: "OCCURRENCE",
      occurrenceStartAt: "2026-03-11T09:00:00.000Z",
      title: "Not a member",
    },
    {
      scope: "OCCURRENCE",
      occurrenceStartAt: "2026-03-10T09:00:00.001Z",
      title: "Wrong millisecond",
    },
    {
      scope: "OCCURRENCE",
      occurrenceStartAt: "2026-03-10T09:00:00.000Z",
      timeZone: "UTC",
    },
    { scope: "SERIES", startsAt: "2026-03-10T11:00:00.000Z" },
    { scope: "SERIES", status: "DONE" },
    { scope: "SERIES", editable: true },
  ])
    assert.equal(
      (
        await a.c.call(cal() + "/events/" + e.id, "PATCH", {
          version: e.version,
          ...body,
        })
      ).status,
      400,
    );
  assert.equal(
    await scoped(a.org, a.user.id, (tx) => tx.calendarException.count()),
    0,
  );
  assert.equal((await ok(range())).data[0].version, 1);
  assert.equal(
    (
      await a.c.call(cal() + "/events", "POST", {
        workspaceId: e.workspaceId,
        title: "Bad all day",
        startsAt: "2026-03-10T00:00:00Z",
        endsAt: "2026-03-11T00:00:00Z",
        timeZone: "Europe/Berlin",
        allDay: true,
      })
    ).status,
    400,
  );
  const day = await event({
    startsAt: "2026-03-09T23:00:00Z",
    endsAt: "2026-03-10T23:00:00Z",
    allDay: true,
  });
  assert.equal(day.allDay, true);
  assert.equal(
    (
      await a.c.call(cal() + "/events/" + day.id, "PATCH", {
        version: 1,
        scope: "SERIES",
        timeZone: "America/New_York",
      })
    ).status,
    400,
  );
  const one = await event();
  assert.equal(
    (
      await a.c.call(cal() + "/events/" + one.id, "DELETE", {
        version: 1,
        scope: "OCCURRENCE",
        occurrenceStartAt: one.startsAt,
      })
    ).status,
    400,
  );
});
test("task deadlines support recurrence completion/exclusion, source cancel/delete and normal deadline edits", async () => {
  let t = await task();
  const mutate = async (fields, method = "PATCH") => {
    await ok(cal() + "/tasks/" + t.id, method, {
      version: t.version,
      scope: "SERIES",
      ...fields,
    });
    t.version++;
  };
  await mutate({
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
    timeZone: "Europe/Berlin",
  });
  await mutate({
    scope: "OCCURRENCE",
    occurrenceStartAt: "2026-03-11T09:00:00.000Z",
    status: "DONE",
  });
  let rows = (await ok(range())).data;
  assert.equal(rows.length, 3);
  assert.equal(
    rows.find((i) => i.originalStartAt === "2026-03-11T09:00:00.000Z").status,
    "DONE",
  );
  assert.equal(
    rows.find((i) => i.originalStartAt === "2026-03-10T09:00:00.000Z").status,
    "TODO",
  );
  assert.equal((await ok(root() + "/tasks/" + t.id)).status, "TODO");
  await mutate(
    { scope: "OCCURRENCE", occurrenceStartAt: "2026-03-12T09:00:00.000Z" },
    "DELETE",
  );
  assert.equal((await ok(range())).data.length, 2);
  for (const fields of [{ endsAt: "2026-03-12T10:00:00Z" }, { allDay: false }])
    assert.equal(
      (
        await a.c.call(cal() + "/tasks/" + t.id, "PATCH", {
          version: t.version,
          scope: "SERIES",
          ...fields,
        })
      ).status,
      400,
    );
  assert.equal(
    (
      await a.c.call(cal() + "/tasks/" + t.id, "DELETE", {
        version: t.version,
        scope: "SERIES",
      })
    ).status,
    400,
  );
  await mutate({ status: "CANCELED" });
  assert.equal((await ok(range())).data.length, 0);
  assert.equal(
    (
      await a.c.call(cal() + "/tasks/" + t.id, "PATCH", {
        version: t.version,
        scope: "OCCURRENCE",
        occurrenceStartAt: "2026-03-10T09:00:00.000Z",
        status: "DONE",
      })
    ).status,
    400,
  );
  await mutate({ status: "TODO" });
  const current = await ok(root() + "/tasks/" + t.id, "PATCH", {
    version: t.version,
    dueAt: "2026-03-15T09:00:00Z",
  });
  t.version = current.version;
  assert.equal(
    await scoped(a.org, a.user.id, (tx) => tx.calendarException.count()),
    0,
  );
  rows = (await ok(range())).data;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].originalStartAt, "2026-03-15T09:00:00.000Z");
  await ok(root() + "/tasks/" + t.id, "DELETE", { version: t.version });
  assert.equal((await ok(range())).data.length, 0);
});
test("real task/event recurrence keeps wallclock across DST and skips absent month dates", async () => {
  await event({
    startsAt: "2026-03-28T09:00:00Z",
    endsAt: "2026-03-28T10:00:00Z",
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  const rows = (await ok(range())).data;
  assert.deepEqual(
    rows.map((i) => i.startsAt),
    [
      "2026-03-28T09:00:00.000Z",
      "2026-03-29T08:00:00.000Z",
      "2026-03-30T08:00:00.000Z",
    ],
  );
  await event({
    startsAt: "2026-01-31T09:00:00Z",
    endsAt: "2026-01-31T10:00:00Z",
    timeZone: "UTC",
    recurrence: { frequency: "MONTHLY", interval: 1, count: 3 },
  });
  const monthly = (await ok(range())).data.filter(
    (i) => i.recurrence.frequency === "MONTHLY",
  );
  assert.deepEqual(
    monthly.map((i) => i.startsAt),
    ["2026-03-31T09:00:00.000Z"],
  );
});
test("all-day spring/fall occurrences preserve local calendar-day span and same schedule retains exceptions", async () => {
  const spring = await event({
    startsAt: "2026-03-27T23:00:00Z",
    endsAt: "2026-03-28T23:00:00Z",
    allDay: true,
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  const rows = (await ok(range())).data;
  assert.deepEqual(
    rows.map((i) => [i.startsAt, i.endsAt]),
    [
      ["2026-03-27T23:00:00.000Z", "2026-03-28T23:00:00.000Z"],
      ["2026-03-28T23:00:00.000Z", "2026-03-29T22:00:00.000Z"],
      ["2026-03-29T22:00:00.000Z", "2026-03-30T22:00:00.000Z"],
    ],
  );
  let e = await change(spring, {
    scope: "OCCURRENCE",
    occurrenceStartAt: spring.startsAt,
    title: "Keep override",
  });
  e = await change(e, {
    title: "Series",
    startsAt: spring.startsAt,
    endsAt: spring.endsAt,
    allDay: true,
    recurrence: spring.recurrence,
    timeZone: spring.timeZone,
  });
  assert.equal((await ok(range())).data[0].title, "Keep override");
  await change(e, {
    scope: "OCCURRENCE",
    occurrenceStartAt: spring.startsAt,
    startsAt: "2026-03-28T23:00:00Z",
  });
  const moved = (await ok(range())).data.find(
    (i) => i.originalStartAt === spring.startsAt,
  );
  assert.equal(moved.endsAt, "2026-03-29T22:00:00.000Z");
  await event({
    startsAt: "2026-10-23T22:00:00Z",
    endsAt: "2026-10-24T22:00:00Z",
    allDay: true,
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  const fall = (await ok(range("2026-10-23T00:00:00Z", "2026-10-28T00:00:00Z")))
    .data;
  assert.deepEqual(
    fall.map((i) => [i.startsAt, i.endsAt]),
    [
      ["2026-10-23T22:00:00.000Z", "2026-10-24T22:00:00.000Z"],
      ["2026-10-24T22:00:00.000Z", "2026-10-25T23:00:00.000Z"],
      ["2026-10-25T23:00:00.000Z", "2026-10-26T23:00:00.000Z"],
    ],
  );
  const halfOpen = (
    await ok(range("2026-10-25T23:00:00Z", "2026-10-26T23:00:00Z"))
  ).data;
  assert.equal(halfOpen.length, 1);
  assert.equal(
    (await ok(range("2026-10-01T00:00:00Z", "2026-12-02T00:00:00Z"))).data
      .length,
    3,
  );
});
test("workspace privacy, private project membership and server-side editable policy protect direct writes", async () => {
  const privateW = await workspace({ visibility: "PRIVATE" });
  const privateEvent = await event({ workspaceId: privateW.id });
  const publicEvent = await event();
  const other = await peer("OWNER");
  assert.equal(
    (await ok(range(), "GET", undefined, 200, other.c)).data.length,
    1,
  );
  assert.equal(
    (
      await other.c.call(cal() + "/events/" + privateEvent.id, "PATCH", {
        version: 1,
        scope: "SERIES",
        title: "Denied",
      })
    ).status,
    404,
  );
  const member = await peer();
  const view = (await ok(range(), "GET", undefined, 200, member.c)).data[0];
  assert.equal(view.editable, false);
  assert.equal(
    (
      await member.c.call(cal() + "/events/" + publicEvent.id, "PATCH", {
        version: 1,
        scope: "SERIES",
        title: "Denied",
      })
    ).status,
    403,
  );
  const guest = await peer("GUEST");
  assert.equal(
    (
      await guest.c.call(cal() + "/events/" + publicEvent.id, "DELETE", {
        version: 1,
        scope: "SERIES",
      })
    ).status,
    403,
  );
  let p = await project();
  const pe = await event({ projectId: p.id, workspaceId: p.workspaceId });
  assert.equal(
    (
      await other.c.call(cal() + "/events/" + pe.id, "PATCH", {
        version: 1,
        scope: "SERIES",
        title: "Denied",
      })
    ).status,
    404,
  );
  assert.equal(
    (await other.c.call(range(undefined, undefined, { projectId: p.id })))
      .status,
    404,
  );
  p = await addMember(p, member, "CONTRIBUTOR");
  await ok(
    cal() + "/events/" + pe.id,
    "PATCH",
    { version: 1, scope: "SERIES", title: "Contributor" },
    200,
    member.c,
  );
  p = await current(p);
  await ok(path(p), "PATCH", { version: p.version, archived: true });
  assert.equal(
    (
      await member.c.call(cal() + "/events/" + pe.id, "PATCH", {
        version: 2,
        scope: "SERIES",
        title: "Archived",
      })
    ).status,
    409,
  );
});
test("tenant foreign IDs and composite exception FKs fail closed, RLS is forced", async () => {
  let e = await event({
    recurrence: { frequency: "DAILY", interval: 1, count: 2 },
  });
  e = await change(e, {
    scope: "OCCURRENCE",
    occurrenceStartAt: e.startsAt,
    title: "Override",
  });
  const b = await signup();
  assert.equal(
    (
      await b.c.call(
        cal() +
          "/items?" +
          new URLSearchParams({
            from: "2026-03-01T00:00:00Z",
            to: "2026-04-01T00:00:00Z",
            timeZone: "UTC",
          }),
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await b.c.call(
        `organizations/${b.org}/calendar/events/${e.id}`,
        "PATCH",
        { version: 2, scope: "SERIES", title: "No" },
      )
    ).status,
    404,
  );
  assert.equal(
    (await scoped(b.org, b.user.id, (tx) => tx.calendarException.findMany()))
      .length,
    0,
  );
  assert.equal((await db.calendarException.findMany()).length, 0);
  await assert.rejects(
    scoped(b.org, b.user.id, (tx) =>
      tx.calendarException.create({
        data: {
          organizationId: b.org,
          eventId: e.id,
          originalStartAt: new Date(e.startsAt),
          startsAt: new Date(e.startsAt),
          endsAt: new Date(e.endsAt),
        },
      }),
    ),
  );
  const rls =
    await db.$queryRaw`SELECT relforcerowsecurity FROM pg_class WHERE relname='CalendarException'`;
  assert.equal(rls[0].relforcerowsecurity, true);
});
test("occurrence keyset pagination is stable and rejects stale, cross-range and foreign cursors", async () => {
  const e = await event({
    recurrence: { frequency: "DAILY", interval: 1, count: 3 },
  });
  const first = await ok(range(undefined, undefined, { limit: 1 }));
  assert.equal(first.pageInfo.hasMore, true);
  const next = await ok(
    range(undefined, undefined, {
      limit: 1,
      cursor: first.pageInfo.nextCursor,
    }),
  );
  assert.notEqual(next.data[0].occurrenceId, first.data[0].occurrenceId);
  const last = await ok(
    range(undefined, undefined, { limit: 1, cursor: next.pageInfo.nextCursor }),
  );
  assert.equal(last.pageInfo.hasMore, false);
  assert.equal(
    (
      await a.c.call(
        range("2026-03-02T00:00:00Z", undefined, {
          cursor: first.pageInfo.nextCursor,
        }),
      )
    ).status,
    400,
  );
  const x = await peer("OWNER");
  assert.equal(
    (
      await x.c.call(
        range(undefined, undefined, { cursor: first.pageInfo.nextCursor }),
      )
    ).status,
    400,
  );
  await change(e, { title: "Changed" });
  assert.equal(
    (
      await a.c.call(
        range(undefined, undefined, { cursor: first.pageInfo.nextCursor }),
      )
    ).status,
    400,
  );
  assert.equal(
    (await a.c.call(range(undefined, undefined, { limit: 201 }))).status,
    400,
  );
  assert.equal(
    (await a.c.call(range("2026-01-01T00:00:00Z", "2026-06-01T00:00:00Z")))
      .status,
    400,
  );
});
test("source limit errors are explicit instead of silently omitting deadlines", async () => {
  await scoped(a.org, a.user.id, (tx) =>
    tx.task.createMany({
      data: Array.from({ length: 1001 }, (_, i) => ({
        organizationId: a.org,
        createdById: a.memberId,
        title: "Bound " + i,
        dueAt: new Date("2026-03-10T09:00:00Z"),
      })),
    }),
  );
  const r = await a.c.call(range());
  assert.equal(r.status, 400);
  assert.match(r.data.error.message, /Слишком много/);
});
test("unrelated accessible projects do not consume the bounded source/project lookup", async () => {
  const p = await project();
  const e = await event({ workspaceId: p.workspaceId, projectId: p.id });
  await scoped(a.org, a.user.id, (tx) =>
    tx.project.createMany({
      data: Array.from({ length: 1001 }, (_, i) => ({
        organizationId: a.org,
        workspaceId: p.workspaceId,
        name: "Unrelated " + i,
        visibility: "ORGANIZATION",
      })),
    }),
  );
  assert.deepEqual(
    (await ok(range(undefined, undefined, { projectId: p.id }))).data.map(
      (i) => i.id,
    ),
    [e.id],
  );
  assert.deepEqual(
    (await ok(range())).data.map((i) => i.id),
    [e.id],
  );
});
test("identical recurrence/TZ reuses its row and invalid until rejects create and merged series/task changes", async () => {
  const e = await event({
    recurrence: {
      frequency: "DAILY",
      interval: 1,
      until: "2026-03-12T09:00:00.000Z",
    },
  });
  const read = () =>
    scoped(a.org, a.user.id, async (tx) => ({
      event: await tx.calendarEvent.findUnique({ where: { id: e.id } }),
      rules: await tx.recurrenceRule.count(),
    }));
  const before = await read();
  await change(e, {
    title: "Same recurrence",
    recurrence: e.recurrence,
    timeZone: e.timeZone,
  });
  const after = await read();
  assert.equal(after.rules, before.rules);
  assert.equal(after.event.recurrenceRuleId, before.event.recurrenceRuleId);
  assert.equal(
    (
      await a.c.call(cal() + "/events/" + e.id, "PATCH", {
        version: 2,
        scope: "SERIES",
        startsAt: "2026-03-15T09:00:00Z",
        endsAt: "2026-03-15T10:00:00Z",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a.c.call(cal() + "/events", "POST", {
        workspaceId: e.workspaceId,
        title: "Empty rule",
        startsAt: "2026-03-10T09:00:00Z",
        endsAt: "2026-03-10T10:00:00Z",
        timeZone: "UTC",
        recurrence: {
          frequency: "DAILY",
          interval: 1,
          until: "2026-03-09T09:00:00Z",
        },
      })
    ).status,
    400,
  );
  const t = await task();
  assert.equal(
    (
      await a.c.call(cal() + "/tasks/" + t.id, "PATCH", {
        version: 1,
        scope: "SERIES",
        recurrence: {
          frequency: "DAILY",
          interval: 1,
          until: "2026-03-09T09:00:00Z",
        },
      })
    ).status,
    400,
  );
  assert.equal((await read()).rules, before.rules);
  assert.equal((await read()).event.version, 2);
});
test("event racing moves have one winner and audit/outbox rollback on stale revision", async () => {
  const e = await event();
  const results = await Promise.all(
    [10, 11].map((h) =>
      a.c.call(cal() + "/events/" + e.id, "PATCH", {
        version: 1,
        scope: "SERIES",
        startsAt: `2026-03-10T${h}:00:00Z`,
        endsAt: `2026-03-10T${h + 1}:00:00Z`,
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const state = await scoped(a.org, a.user.id, async (tx) => ({
    row: await tx.calendarEvent.findUnique({ where: { id: e.id } }),
    audit: await tx.auditLog.findMany({ where: { resourceId: e.id } }),
    outbox: await tx.outboxEvent.findMany({ where: { resourceId: e.id } }),
  }));
  assert.equal(state.row.version, 2);
  assert.equal(state.audit.length, 2);
  assert.equal(state.outbox.length, 2);
  assert.ok(!JSON.stringify(state.audit).includes(e.title));
});
test("calendar and normal task writes share project-first locking and board revisions", async () => {
  const p = await project(),
    created = await addTask(p);
  await ok(cal() + "/tasks/" + created.task.id, "PATCH", {
    version: 1,
    scope: "SERIES",
    startsAt: "2026-03-10T09:00:00Z",
  });
  const results = await Promise.all([
    a.c.call(cal() + "/tasks/" + created.task.id, "PATCH", {
      version: 2,
      scope: "SERIES",
      startsAt: "2026-03-11T09:00:00Z",
    }),
    a.c.call(taskPath(created.task), "PATCH", { version: 2, title: "Race" }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await current(p)).version, created.project.version + 2);
  const now = await ok(taskPath(created.task));
  await ok(cal() + "/tasks/" + now.id, "PATCH", {
    version: now.version,
    scope: "SERIES",
    status: "DONE",
  });
  const b = await board(p),
    row = b.tasks.find((t) => t.id === now.id);
  assert.equal(row.columnId, b.columns.find((c) => c.status === "DONE").id);
  assert.ok(row.completedAt);
});
test("calendar denies unauthenticated reads, CSRF-less mutations, unknown fields and invalid preferences", async () => {
  assert.equal((await client().call(range())).status, 401);
  assert.equal(
    (
      await fetch(base + "/" + cal() + "/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
    ).status,
    403,
  );
  for (const body of [
    { timeZone: "Not/AZone" },
    { timeZone: "UTC", userId: randomUUID() },
  ])
    assert.equal(
      (await a.c.call(cal() + "/preferences", "PATCH", body)).status,
      400,
    );
  const w = await workspace();
  assert.equal(
    (
      await a.c.call(cal() + "/events", "POST", {
        workspaceId: w.id,
        title: "No",
        startsAt: "2026-03-10T09:00:00Z",
        endsAt: "2026-03-10T10:00:00Z",
        timeZone: "UTC",
        ownerMemberId: randomUUID(),
      })
    ).status,
    400,
  );
  assert.equal(
    (await a.c.call(cal() + "/preferences?userId=" + randomUUID())).status,
    400,
  );
});

test("normal task deadline edit cannot invalidate an existing recurrence until boundary", async () => {
  const t = await task();
  await ok(cal() + "/tasks/" + t.id, "PATCH", {
    version: 1,
    scope: "SERIES",
    timeZone: "UTC",
    recurrence: {
      frequency: "DAILY",
      interval: 1,
      until: "2026-03-12T09:00:00.000Z",
    },
  });
  const before = (await ok(range())).data;
  assert.equal(
    (
      await a.c.call(root() + "/tasks/" + t.id, "PATCH", {
        version: 2,
        dueAt: "2026-03-15T09:00:00.000Z",
      })
    ).status,
    400,
  );
  const unchanged = await ok(root() + "/tasks/" + t.id);
  assert.equal(unchanged.version, 2);
  assert.equal(unchanged.dueAt, "2026-03-10T09:00:00.000Z");
  assert.deepEqual((await ok(range())).data, before);
});
