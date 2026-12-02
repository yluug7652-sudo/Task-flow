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
const base = "http://127.0.0.1:4300",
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
      API_PORT: "4300",
      AUTH_RATE_NAMESPACE: "taskflow:test:projects:" + randomUUID(),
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
test("real workspace/project/board defaults, metadata/progress and soft delete", async () => {
  let p = await project();
  assert.equal(p.role, "MANAGER");
  assert.deepEqual(p.progress, { total: 0, done: 0, percent: 0 });
  const b = await board(p);
  assert.deepEqual(
    b.columns.map((c) => c.status),
    ["TODO", "IN_PROGRESS", "DONE"],
  );
  const created = await addTask(p);
  p = created.project;
  const t = created.task;
  assert.equal(t.projectId, p.id);
  assert.equal(t.columnId, b.columns[0].id);
  assert.equal(p.progress.total, 1);
  const moved = await ok(path(p) + "/board/move", "PATCH", {
    version: p.version,
    taskId: t.id,
    columnId: b.columns[2].id,
  });
  assert.equal(moved.task.status, "DONE");
  assert.ok(moved.task.completedAt);
  assert.equal(moved.project.progress.percent, 100);
  p = await ok(path(p), "PATCH", {
    version: moved.project.version,
    name: "Новое имя",
    description: "Описание",
    dueAt: "2027-01-01T00:00:00Z",
  });
  assert.equal(p.name, "Новое имя");
  await ok(path(p), "DELETE", { version: p.version });
  assert.equal((await a.c.call(path(p))).status, 404);
  assert.equal((await a.c.call(taskPath(t))).status, 404);
});
test("private ACL has no OWNER/ADMIN bypass, direct task and all child paths use ACL", async () => {
  const p = await project(),
    { task: t } = await addTask(p),
    admin = await peer("ADMIN");
  for (const suffix of ["", "/board", "/members", "/activity"])
    assert.equal((await admin.c.call(path(p) + suffix)).status, 404);
  for (const suffix of ["", "/comments", "/subtasks"])
    assert.equal((await admin.c.call(taskPath(t) + suffix)).status, 404);
  assert.equal(
    (
      await admin.c.call(taskPath(t), "PATCH", {
        version: t.version,
        title: "stolen",
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await admin.c.call(taskPath(t) + "/comments", "POST", {
        version: t.version,
        body: "stolen",
      })
    ).status,
    404,
  );
  assert.equal((await admin.c.call(root() + "/projects")).data.data.length, 0);
  await addMember(p, admin, "CONTRIBUTOR");
  assert.equal((await admin.c.call(taskPath(t))).status, 200);
  const edited = await ok(
    taskPath(t),
    "PATCH",
    { version: t.version, title: "Allowed" },
    200,
    admin.c,
  );
  assert.equal(edited.title, "Allowed");
  assert.equal((await current(p)).version, 4);
  await ok(
    taskPath(t) + "/comments",
    "POST",
    { version: edited.version, body: "Plain <script>data</script>" },
    201,
    admin.c,
  );
  const detail = (await admin.c.call(taskPath(t))).data;
  await ok(taskPath(t), "DELETE", { version: detail.version }, 200, admin.c);
});
test("organization visibility grants VIEWER, explicit contributor and GUEST remain enforced", async () => {
  const p = await project({ visibility: "ORGANIZATION" }),
    { task: t } = await addTask(p),
    x = await peer(),
    guest = await peer("GUEST");
  assert.equal((await x.c.call(path(p))).data.role, "VIEWER");
  assert.equal(
    (await x.c.call(taskPath(t), "PATCH", { version: 1, title: "x" })).status,
    403,
  );
  await addMember(p, x);
  await addMember(p, guest, "MANAGER");
  assert.equal((await guest.c.call(path(p))).data.role, "VIEWER");
  for (const c of [x.c, guest.c])
    assert.equal(
      (
        await c.call(path(p), "PATCH", {
          version: (await current(p)).version,
          name: "No",
        })
      ).status,
      403,
    );
  assert.equal(
    (
      await guest.c.call(taskPath(t) + "/subtasks", "POST", {
        version: 1,
        title: "No",
      })
    ).status,
    403,
  );
  assert.equal(
    (await guest.c.call(root() + "/workspaces", "POST", { name: "No" })).status,
    403,
  );
});
test("workspace PRIVATE requires explicit access; member lookup is enumeration safe", async () => {
  let p = await project({ visibility: "ORGANIZATION" });
  const x = await peer();
  await scoped(a.org, a.user.id, (tx) =>
    tx.workspace.update({
      where: { id: p.workspaceId },
      data: { visibility: "PRIVATE" },
    }),
  );
  assert.equal((await x.c.call(path(p))).status, 404);
  assert.equal((await x.c.call(root() + "/workspaces")).data.data.length, 0);
  const unavailable = await a.c.call(path(p) + "/members", "POST", {
    version: p.version,
    email: x.email,
    role: "VIEWER",
  });
  const missing = await a.c.call(path(p) + "/members", "POST", {
    version: p.version,
    email: "missing@example.test",
    role: "VIEWER",
  });
  assert.equal(unavailable.status, 400);
  assert.equal(unavailable.data.error.message, missing.data.error.message);
  assert.equal(
    (
      await x.c.call(root() + "/projects", "POST", {
        workspaceId: p.workspaceId,
        name: "No",
      })
    ).status,
    404,
  );
  await scoped(a.org, a.user.id, (tx) =>
    tx.workspaceMember.create({
      data: {
        organizationId: a.org,
        workspaceId: p.workspaceId,
        memberId: x.memberId,
        role: "VIEWER",
      },
    }),
  );
  p = await addMember(p, x, "VIEWER");
  assert.equal((await x.c.call(path(p))).status, 200);
});
test("membership last manager, role changes/removal and suspension are authoritative", async () => {
  let p = await project();
  const x = await peer();
  assert.equal(
    (
      await a.c.call(path(p) + "/members/" + a.memberId, "DELETE", {
        version: p.version,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/members/" + a.memberId, "PATCH", {
        version: p.version,
        role: "VIEWER",
      })
    ).status,
    409,
  );
  p = await addMember(p, x, "MANAGER");
  p = await ok(path(p) + "/members/" + x.memberId, "PATCH", {
    version: p.version,
    role: "VIEWER",
  });
  assert.equal(
    (
      await x.c.call(path(p) + "/columns", "POST", {
        version: p.version,
        name: "No",
        status: "TODO",
      })
    ).status,
    403,
  );
  p = await ok(path(p) + "/members/" + x.memberId, "DELETE", {
    version: p.version,
  });
  assert.equal((await x.c.call(path(p))).status, 404);
  p = await addMember(p, x);
  await scoped(a.org, a.user.id, (tx) =>
    tx.organizationMember.update({
      where: { id: x.memberId },
      data: { status: "SUSPENDED" },
    }),
  );
  assert.equal((await x.c.call(path(p))).status, 403);
  assert.equal(
    (await a.c.call(path(p) + "/members")).data.data.some(
      (m) => m.memberId === x.memberId,
    ),
    false,
  );
});
test("column CRUD/order is scoped, status sync atomic, nonempty and final column protected", async () => {
  let p = await project(),
    b = await board(p),
    created = await addTask(p);
  p = created.project;
  assert.equal(
    (
      await a.c.call(path(p) + "/columns/" + b.columns[0].id, "DELETE", {
        version: p.version,
      })
    ).status,
    409,
  );
  p = await ok(path(p) + "/columns/" + b.columns[0].id, "PATCH", {
    version: p.version,
    status: "DONE",
    name: "Finished",
  });
  const t = (await a.c.call(taskPath(created.task))).data;
  assert.equal(t.status, "DONE");
  assert.ok(t.completedAt);
  assert.equal(t.version, 2);
  p = await ok(
    path(p) + "/columns",
    "POST",
    { version: p.version, name: "Review", status: "IN_PROGRESS" },
    201,
  );
  b = await board(p);
  const ids = b.columns.map((c) => c.id).reverse();
  p = await ok(path(p) + "/columns/order", "PATCH", {
    version: p.version,
    columnIds: ids,
  });
  assert.deepEqual(
    (await board(p)).columns.map((c) => c.id),
    ids,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/columns/order", "PATCH", {
        version: p.version,
        columnIds: [ids[0], ids[0]],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/columns/" + randomUUID(), "PATCH", {
        version: p.version,
        name: "No",
      })
    ).status,
    404,
  );
  p = await ok(path(p) + "/columns/" + ids[0], "DELETE", {
    version: p.version,
  });
  assert.equal((await board(p)).columns.length, 3);
});
test("board concurrent move optimistic revision allows exactly one winner and dense persisted order", async () => {
  let p = await project();
  const one = await addTask(p),
    two = await addTask(p);
  p = two.project;
  const b = await board(p);
  const results = await Promise.all(
    [one.task, two.task].map((t) =>
      a.c.call(path(p) + "/board/move", "PATCH", {
        version: p.version,
        taskId: t.id,
        columnId: b.columns[1].id,
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const latest = await board(p);
  assert.equal(latest.project.version, p.version + 1);
  assert.deepEqual(latest.tasks.map((t) => t.position).sort(), ["0", "1"]);
  const first = latest.tasks[0],
    last = latest.tasks[1];
  const r = await ok(path(p) + "/board/move", "PATCH", {
    version: latest.project.version,
    taskId: last.id,
    columnId: first.columnId,
    beforeTaskId: first.id,
  });
  assert.equal(r.task.position, "0");
  assert.equal((await board(p)).tasks[0].id, last.id);
});
test("dependency same-project/cycle/concurrent protections and deletion unlink", async () => {
  let p = await project();
  const one = await addTask(p),
    two = await addTask(p),
    three = await addTask(p);
  p = three.project;
  const dep = (t) => path(p) + "/tasks/" + t.id + "/dependencies";
  p = await ok(
    dep(one.task),
    "POST",
    { version: p.version, dependsOnTaskId: two.task.id },
    201,
  );
  p = await ok(
    dep(two.task),
    "POST",
    { version: p.version, dependsOnTaskId: three.task.id },
    201,
  );
  assert.equal(
    (
      await a.c.call(dep(three.task), "POST", {
        version: p.version,
        dependsOnTaskId: one.task.id,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a.c.call(dep(three.task), "POST", {
        version: p.version,
        dependsOnTaskId: three.task.id,
      })
    ).status,
    400,
  );
  const other = await project(),
    foreign = await addTask(other);
  assert.equal(
    (
      await a.c.call(dep(one.task), "POST", {
        version: p.version,
        dependsOnTaskId: foreign.task.id,
      })
    ).status,
    404,
  );
  const edges = (await a.c.call(dep(one.task))).data.data;
  assert.equal(edges[0].title, two.task.title);
  p = await ok(dep(one.task) + "/" + edges[0].id, "DELETE", {
    version: p.version,
  });
  const results = await Promise.all(
    [
      [one.task, two.task],
      [two.task, one.task],
    ].map(([from, to]) =>
      a.c.call(dep(from), "POST", {
        version: p.version,
        dependsOnTaskId: to.id,
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const loser = results.findIndex((r) => r.status === 409),
    pairs = [
      [one.task, two.task],
      [two.task, one.task],
    ],
    latest = await current(p);
  assert.equal(
    (
      await a.c.call(dep(pairs[loser][0]), "POST", {
        version: latest.version,
        dependsOnTaskId: pairs[loser][1].id,
      })
    ).status,
    400,
  );
  await ok(taskPath(two.task), "DELETE", { version: two.task.version });
  assert.equal((await a.c.call(dep(one.task))).data.data.length, 0);
});
test("attach preserves real children/tags, requires ownership, and closes old standalone list", async () => {
  let t = await ok(root() + "/tasks", "POST", { title: "Standalone" }, 201);
  t = await ok(
    taskPath(t) + "/subtasks",
    "POST",
    { version: t.version, title: "Child" },
    201,
  );
  t = await ok(
    taskPath(t) + "/tags",
    "POST",
    { version: t.version, name: "Keep" },
    201,
  );
  let p = await project(),
    x = await peer();
  p = await addMember(p, x);
  assert.equal(
    (
      await x.c.call(path(p) + "/tasks/" + t.id + "/attach", "POST", {
        version: p.version,
        taskVersion: t.version,
      })
    ).status,
    403,
  );
  const moved = await ok(
    path(p) + "/tasks/" + t.id + "/attach",
    "POST",
    { version: p.version, taskVersion: t.version },
    201,
  );
  assert.equal(moved.task.counts.subtasks, 1);
  assert.equal(moved.task.tags[0].name, "Keep");
  assert.equal(
    (await a.c.call(root() + "/tasks")).data.data.some(
      (row) => row.id === t.id,
    ),
    false,
  );
  assert.equal((await a.c.call(taskPath(t) + "/subtasks")).data.data.length, 1);
  assert.equal(
    (
      await a.c.call(path(p) + "/tasks/" + t.id + "/attach", "POST", {
        version: moved.project.version,
        taskVersion: moved.task.version,
      })
    ).status,
    404,
  );
});
test("archived projects reject board and direct task/child mutations, manager can unarchive", async () => {
  let p = await project(),
    created = await addTask(p);
  p = created.project;
  const b = await board(p);
  p = await ok(path(p), "PATCH", { version: p.version, archived: true });
  assert.equal(
    (
      await a.c.call(taskPath(created.task), "PATCH", {
        version: created.task.version,
        title: "No",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await a.c.call(taskPath(created.task) + "/comments", "POST", {
        version: created.task.version,
        body: "No",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/board/move", "PATCH", {
        version: p.version,
        taskId: created.task.id,
        columnId: b.columns[1].id,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/tasks", "POST", {
        version: p.version,
        title: "No",
      })
    ).status,
    409,
  );
  p = await ok(path(p), "PATCH", { version: p.version, archived: false });
  assert.equal(p.archivedAt, null);
  await ok(taskPath(created.task), "PATCH", {
    version: created.task.version,
    title: "Yes",
  });
});
test("pagination/filter cursors are bounded, stable and scope-bound; malformed writes are rejected", async () => {
  let p = await project();
  await addTask(p, "Alpha");
  await addTask(p, "Beta");
  await addTask(p, "Gamma");
  let r = await ok(path(p) + "/board?limit=1");
  const ids = [r.tasks[0].id];
  while (r.pageInfo.hasMore) {
    r = await ok(path(p) + "/board?limit=1&cursor=" + r.pageInfo.nextCursor);
    ids.push(r.tasks[0].id);
  }
  assert.equal(new Set(ids).size, 3);
  assert.equal((await ok(path(p) + "/board?q=Beta")).tasks.length, 1);
  assert.equal((await a.c.call(path(p) + "/board?limit=500")).status, 400);
  const first = await ok(path(p) + "/board?limit=1");
  p = await current(p);
  p = await ok(path(p), "PATCH", { version: p.version, name: "Revision" });
  assert.equal(
    (
      await a.c.call(
        path(p) + "/board?limit=1&cursor=" + first.pageInfo.nextCursor,
      )
    ).status,
    400,
  );
  for (const [suffix, method, body] of [
    ["", "PATCH", { version: p.version, organizationId: randomUUID() }],
    [
      "/tasks",
      "POST",
      { version: p.version, title: "x", projectId: randomUUID() },
    ],
    ["/columns/order", "PATCH", { version: p.version, columnIds: [] }],
    [
      "/board/move",
      "PATCH",
      { version: p.version, taskId: randomUUID(), columnId: randomUUID() },
    ],
  ])
    assert.ok(
      [400, 404].includes(
        (await a.c.call(path(p) + suffix, method, body)).status,
      ),
    );
  assert.equal(
    (
      await a.c.call(
        path(p) + "/columns/" + randomUUID() + "/unexpected",
        "PATCH",
        { version: p.version, name: "No" },
      )
    ).status,
    404,
  );
});
test("foreign tenant IDs, missing columns/tasks/members never mutate and RLS stays forced", async () => {
  let p = await project();
  const t = await addTask(p);
  p = t.project;
  const b = await signup();
  assert.equal((await b.c.call(path(p))).status, 403);
  assert.equal((await b.c.call(root(b) + "/projects/" + p.id)).status, 404);
  assert.equal(
    (
      await a.c.call(path(p) + "/members/" + randomUUID(), "DELETE", {
        version: p.version,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/tasks", "POST", {
        version: p.version,
        title: "No",
        columnId: randomUUID(),
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/board/move", "PATCH", {
        version: p.version,
        taskId: randomUUID(),
        columnId: (await board(p)).columns[0].id,
      })
    ).status,
    404,
  );
  const foreignRows = await scoped(b.org, b.user.id, (tx) =>
    tx.project.findMany({ where: { id: p.id } }),
  );
  assert.equal(foreignRows.length, 0);
  await assert.rejects(
    scoped(b.org, b.user.id, (tx) =>
      tx.projectColumn.create({
        data: {
          organizationId: a.org,
          projectId: p.id,
          name: "RLS",
          position: 10,
          status: "TODO",
        },
      }),
    ),
  );
  assert.equal((await current(p)).version, p.version);
});
test("audit/outbox are atomic content-free aggregates; failed mutation leaves no events", async () => {
  let p = await project();
  const created = await addTask(p);
  p = created.project;
  const read = () =>
    scoped(a.org, a.user.id, async (tx) => ({
      audits: await tx.auditLog.findMany({
        where: { organizationId: a.org, resourceId: p.id },
      }),
      events: await tx.outboxEvent.findMany({
        where: { organizationId: a.org, resourceId: p.id },
      }),
    }));
  const before = await read();
  assert.equal(before.audits.length, 2);
  assert.equal(before.events.length, 2);
  assert.equal(
    (
      await a.c.call(path(p) + "/tasks", "POST", {
        version: p.version - 1,
        title: "secret",
      })
    ).status,
    409,
  );
  assert.deepEqual(await read(), before);
  await ok(
    taskPath(created.task) + "/comments",
    "POST",
    { version: created.task.version, body: "secret comment" },
    201,
  );
  const after = await read();
  assert.equal(after.audits.length, 3);
  assert.equal(after.events.length, 3);
  assert.equal(after.audits.at(-1).resourceType, "Project");
  assert.ok(!JSON.stringify(after).includes("secret comment"));
});
test("organization OWNER without explicit private membership cannot read or attach; suspension fails", async () => {
  let p = await project(),
    created = await addTask(p);
  p = created.project;
  const owner = await peer("OWNER");
  assert.equal((await owner.c.call(path(p))).status, 404);
  assert.equal((await owner.c.call(taskPath(created.task))).status, 404);
  assert.equal(
    (
      await owner.c.call(taskPath(created.task) + "/tags", "POST", {
        version: 1,
        name: "No",
      })
    ).status,
    404,
  );
  p = await addMember(p, owner);
  assert.equal((await owner.c.call(taskPath(created.task))).status, 200);
  await scoped(a.org, a.user.id, (tx) =>
    tx.organizationMember.update({
      where: { id: owner.memberId },
      data: { status: "SUSPENDED" },
    }),
  );
  assert.equal((await owner.c.call(path(p))).status, 403);
});
test("foreign same-tenant columns, tasks, dependency IDs and members cannot be substituted", async () => {
  let p = await project(),
    q = await project(),
    t = await addTask(p),
    u = await addTask(q);
  p = t.project;
  q = u.project;
  const foreignColumn = (await board(q)).columns[0];
  assert.equal(
    (
      await a.c.call(path(p) + "/board/move", "PATCH", {
        version: p.version,
        taskId: t.task.id,
        columnId: foreignColumn.id,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await a.c.call(path(p) + "/columns/" + foreignColumn.id, "DELETE", {
        version: p.version,
      })
    ).status,
    404,
  );
  assert.equal(
    (await a.c.call(path(p) + "/tasks/" + u.task.id + "/dependencies")).status,
    404,
  );
  assert.equal(
    (
      await a.c.call(
        path(p) + "/tasks/" + t.task.id + "/dependencies/" + randomUUID(),
        "DELETE",
        { version: p.version },
      )
    ).status,
    404,
  );
  assert.equal((await current(p)).version, p.version);
});
test("project and workspace list/member/activity keysets are bounded and scope-safe", async () => {
  let p = await project({ name: "Unique-" + randomUUID() }),
    q = await project(),
    x = await peer();
  p = await addMember(p, x, "VIEWER");
  const first = await ok(root() + "/projects?limit=1"),
    next = await ok(
      root() + "/projects?limit=1&cursor=" + first.pageInfo.nextCursor,
    );
  assert.notEqual(first.data[0].id, next.data[0].id);
  assert.equal(next.pageInfo.hasMore, false);
  const workspaces = await ok(root() + "/workspaces?limit=1");
  assert.ok(workspaces.pageInfo.hasMore);
  assert.equal(
    (
      await a.c.call(
        root() + "/projects?cursor=" + workspaces.pageInfo.nextCursor,
      )
    ).status,
    400,
  );
  const members = await ok(path(p) + "/members?limit=1"),
    last = await ok(
      path(p) + "/members?limit=1&cursor=" + members.pageInfo.nextCursor,
    );
  assert.notEqual(members.data[0].memberId, last.data[0].memberId);
  assert.equal(last.pageInfo.hasMore, false);
  const activity = await ok(path(p) + "/activity?limit=1");
  assert.ok(activity.pageInfo.hasMore);
  assert.equal(
    (
      await a.c.call(
        path(q) + "/activity?cursor=" + activity.pageInfo.nextCursor,
      )
    ).status,
    400,
  );
  assert.deepEqual(Object.keys(activity.data[0]).sort(), [
    "action",
    "createdAt",
    "id",
  ]);
});
test("concurrent direct task updates and board moves share one project-first lock order", async () => {
  const p = await project(),
    created = await addTask(p),
    b = await board(p),
    t = created.task;
  const results = await Promise.all([
    a.c.call(taskPath(t), "PATCH", { version: t.version, title: "Race" }),
    a.c.call(path(p) + "/board/move", "PATCH", {
      version: created.project.version,
      taskId: t.id,
      columnId: b.columns[1].id,
    }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const latest = await current(p);
  assert.equal(latest.version, created.project.version + 1);
});
test("project mutations require CSRF; sessionless reads denied and project limiter cannot spoof forwarded IP", async () => {
  const p = await project();
  assert.equal(
    (
      await fetch(base + "/" + path(p), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: p.version, name: "No" }),
      })
    ).status,
    403,
  );
  assert.equal((await client().call(path(p))).status, 401);
  const limited = await peer();
  for (let i = 0; i < 120; i++)
    assert.equal((await limited.c.call(root() + "/workspaces")).status, 200);
  assert.equal(
    (
      await limited.c.call(root() + "/workspaces", "GET", undefined, {
        "x-forwarded-for": "203.0.113.55",
      })
    ).status,
    429,
  );
  const x = await peer();
  assert.equal((await x.c.call(root() + "/workspaces")).status, 200);
});
test("manager self-removal commits safely while stale GUEST manager never satisfies last-manager guard", async () => {
  let p = await project();
  const guest = await peer("GUEST"),
    manager = await peer();
  p = await addMember(p, guest, "MANAGER");
  assert.equal(
    (
      await a.c.call(path(p) + "/members/" + a.memberId, "DELETE", {
        version: p.version,
      })
    ).status,
    409,
  );
  p = await ok(path(p) + "/members/" + guest.memberId, "DELETE", {
    version: p.version,
  });
  p = await addMember(p, manager, "MANAGER");
  const removed = await ok(path(p) + "/members/" + a.memberId, "DELETE", {
    version: p.version,
  });
  assert.equal(removed.id, p.id);
  assert.equal(removed.version, p.version + 1);
  assert.equal((await a.c.call(path(p))).status, 404);
  assert.equal((await manager.c.call(path(p))).status, 200);
});
test("direct task status changes choose a matching board column or reject without changing aggregate", async () => {
  const p = await project(),
    created = await addTask(p),
    b = await board(p),
    t = created.task;
  assert.equal(
    (
      await a.c.call(taskPath(t), "PATCH", {
        version: t.version,
        status: "CANCELED",
      })
    ).status,
    400,
  );
  assert.equal((await current(p)).version, created.project.version);
  const changed = await ok(taskPath(t), "PATCH", {
    version: t.version,
    status: "DONE",
  });
  assert.ok(changed.completedAt);
  const persisted = await board(p),
    row = persisted.tasks.find((r) => r.id === t.id);
  assert.equal(row.columnId, b.columns.find((c) => c.status === "DONE").id);
  assert.equal(persisted.project.version, created.project.version + 1);
  const cleared = await ok(taskPath(t), "PATCH", {
    version: changed.version,
    status: "TODO",
  });
  assert.equal(cleared.completedAt, null);
  assert.equal(
    (await board(p)).tasks[0].columnId,
    b.columns.find((c) => c.status === "TODO").id,
  );
});
