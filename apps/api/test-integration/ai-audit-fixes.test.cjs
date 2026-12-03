// PHASE9 FINAL AUDIT FIXES: real HTTP API + real worker + real PostgreSQL (FORCE RLS) + real Redis.
// Fix 1: quota/budget reservations carry the expected tokens/cost of in-flight requests.
// Fix 3: SCHEDULE_BLOCK is bound to the source task version; stale sources → 409 AI_STALE, atomically.
// The language model is the local OpenAI-compatible TEST DOUBLE (scripts/ai-provider-stub.cjs).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const H = require("./helpers-phase8.cjs");
const { createStub } = require("../../../scripts/ai-provider-stub.cjs");
const { AiUsageService, RESERVATION_EXPIRED } = require("../dist/modules/ai/ai-usage.service.js");

const KEY = "test-only-ai-key-" + randomUUID();
const STUB = 4368, WORKER = 4367, PORT = 4361;
const base = `http://127.0.0.1:${PORT}`;
const TZ = "Europe/Berlin";
const MAX_OUT = 4000, CAP = 40, IN_COST = 0.5, OUT_COST = 1.5, FREE_TOKENS = 60_000, FREE_REQUESTS = 30;
const env = {
  AI_PROVIDER: "openai-compatible",
  AI_BASE_URL: `http://127.0.0.1:${STUB}/v1`,
  AI_API_KEY: KEY,
  AI_MODEL: "stub-model-1",
  AI_TIMEOUT_MS: "3000",
  AI_TOTAL_TIMEOUT_MS: "8000",
  AI_MAX_RETRIES: "0",
  AI_MAX_OUTPUT_TOKENS: String(MAX_OUT),
  AI_INPUT_COST_PER_1K_USD: String(IN_COST),
  AI_OUTPUT_COST_PER_1K_USD: String(OUT_COST),
  AI_MONTHLY_BUDGET_USD: String(CAP),
  AI_USER_RATE_LIMIT: "500",
};
let stub, worker, api;
const AI = (o, p = "") => `organizations/${o.org}/ai${p}`;
const mode = (m, delayMs = 0) => fetch(`http://127.0.0.1:${STUB}/__control`, { method: "POST", body: JSON.stringify({ mode: m, delayMs }) });
const reasonOf = (r) => r.data?.error?.reason;
const localDate = (offsetDays = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offsetDays * 86400000));
const task = (x, body) => H.ok(x.c, `organizations/${x.org}/tasks`, "POST", body, 201);
const rows = (x) => H.scoped(x.org, x.user.id, (tx) => tx.aIUsage.findMany({ where: { organizationId: x.org, provider: { not: "rules" } }, orderBy: { createdAt: "asc" } }));
const seed = (x, data) =>
  H.scoped(x.org, x.user.id, (tx) =>
    tx.aIUsage.create({
      data: { organizationId: x.org, actorMemberId: x.memberId, provider: "seed", model: "seed", feature: "TASK_BREAKDOWN", requestId: randomUUID(), status: "SUCCEEDED", ...data },
    }),
  );
const used = (list) => list.filter((r) => r.status === "SUCCEEDED").reduce((n, r) => n + r.inputTokens + r.outputTokens, 0);
const spent = (list) => list.filter((r) => r.status !== "PENDING").reduce((n, r) => n + Number(r.costUsd), 0);
const config = { AI_RESERVATION_TTL_SECONDS: 300, AI_INPUT_COST_PER_1K_USD: IN_COST, AI_OUTPUT_COST_PER_1K_USD: OUT_COST, AI_MONTHLY_BUDGET_USD: CAP };
const usageService = new AiUsageService({ getOrThrow: (k) => config[k] });

/** One real breakdown with a slow provider: returns the reservation as seen WHILE it is in flight. */
async function measureReservation(x, taskId) {
  await mode("ok", 1200);
  const call = x.c.call(AI(x, "/breakdown"), "POST", { taskId });
  const pending = await H.waitFor(async () => (await rows(x)).find((r) => r.status === "PENDING"), "pending reservation", 5000);
  const done = await call;
  assert.equal(done.status, 201, JSON.stringify(done.data));
  const final = (await rows(x)).find((r) => r.id === pending.id);
  await mode("ok");
  return { pending, final, tokens: pending.inputTokens + pending.outputTokens, cost: Number(pending.costUsd) };
}

before(async () => {
  stub = createStub({ expectKey: KEY });
  await stub.listen(STUB);
  worker = await H.startWorker(WORKER);
  api = await H.startApi(PORT, env);
});
after(async () => {
  await H.stop(api);
  await H.stop(worker);
  await stub.close();
  await H.cleanup();
});

test("fix 1: reservation holds the expected tokens/cost while in flight and is replaced by actual usage", async () => {
  const X = await H.register(base);
  const t = await task(X, { title: "Резерв токенов" });
  const m = await measureReservation(X, t.id);
  assert.equal(m.pending.outputTokens, MAX_OUT, "output reserved at the hard cap");
  assert.ok(m.pending.inputTokens > 0, "input estimated from the real prompt");
  assert.ok(Math.abs(m.cost - (m.pending.inputTokens * IN_COST + MAX_OUT * OUT_COST) / 1000) < 1e-6, "expected cost reserved");
  assert.equal(m.final.status, "SUCCEEDED");
  assert.ok(m.final.outputTokens < MAX_OUT && m.final.inputTokens > 0, "estimate replaced by provider-reported usage");
  assert.ok(m.final.inputTokens <= m.pending.inputTokens, "estimate is conservative");
  assert.ok(Math.abs(Number(m.final.costUsd) - (m.final.inputTokens * IN_COST + m.final.outputTokens * OUT_COST) / 1000) < 1e-6);
});

test("fix 1: parallel requests reserve tokens — only those whose estimate still fits are admitted", async () => {
  const X = await H.register(base);
  const t = await task(X, { title: "Параллельные токены" });
  const m = await measureReservation(X, t.id);
  // Leave room for 2.5 reservations: before the fix all 4 parallel calls passed (count/tokens < limit).
  const room = Math.floor(2.5 * m.tokens);
  await seed(X, { inputTokens: FREE_TOKENS - used(await rows(X)) - room });
  await mode("ok", 800);
  const burst = await Promise.all([1, 2, 3, 4].map(() => X.c.call(AI(X, "/breakdown"), "POST", { taskId: t.id })));
  assert.deepEqual(burst.map((r) => r.status).sort(), [201, 201, 429, 429]);
  assert.ok(burst.filter((r) => r.status === 429).every((r) => reasonOf(r) === "AI_QUOTA_EXCEEDED"));
  await mode("ok");
  const after = await rows(X);
  assert.equal(after.filter((r) => r.status === "PENDING").length, 0, "no reservation left behind");
  assert.ok(used(after) <= FREE_TOKENS, "monthly token quota never overshot");
  // Finished calls released the unused part of their reservations → there is room again.
  await H.ok(X.c, AI(X, "/breakdown"), "POST", { taskId: t.id }, 201);
});

test("fix 1: parallel requests reserve budget — expected cost of in-flight calls counts against the cap", async () => {
  const Y = await H.register(base);
  const t = await task(Y, { title: "Параллельный бюджет" });
  const m = await measureReservation(Y, t.id);
  // A failed call that still billed (e.g. invalid output) counts in spend: use it to leave 2.5 calls of budget.
  await seed(Y, { status: "FAILED", errorCode: "INVALID_OUTPUT", costUsd: (CAP - spent(await rows(Y)) - 2.5 * m.cost).toFixed(8) });
  await mode("ok", 800);
  const burst = await Promise.all([1, 2, 3, 4].map(() => Y.c.call(AI(Y, "/breakdown"), "POST", { taskId: t.id })));
  assert.deepEqual(burst.map((r) => r.status).sort(), [201, 201, 429, 429]);
  assert.ok(burst.filter((r) => r.status === 429).every((r) => reasonOf(r) === "AI_BUDGET_EXCEEDED"));
  await mode("ok");
  assert.ok(spent(await rows(Y)) <= CAP, "budget never overshot");
  const s = await H.ok(Y.c, AI(Y, "/status"));
  assert.ok(s.budget.spentUsd <= CAP);
});

test("fix 1: limit exhaustion — the monthly request quota admits exactly the remaining requests", async () => {
  const Z = await H.register(base);
  const B = await H.join(base, Z, "MEMBER");
  const t = await task(Z, { title: "Исчерпание лимита" });
  // 29 finished calls of another member this month (keeps Z's daily limit out of the picture).
  await H.scoped(Z.org, Z.user.id, (tx) =>
    tx.aIUsage.createMany({
      data: Array.from({ length: FREE_REQUESTS - 1 }, () => ({
        organizationId: Z.org, actorMemberId: B.memberId, provider: "seed", model: "seed", feature: "TASK_BREAKDOWN", requestId: randomUUID(), status: "SUCCEEDED", inputTokens: 10,
      })),
    }),
  );
  await mode("ok", 600);
  const burst = await Promise.all([1, 2, 3].map(() => Z.c.call(AI(Z, "/breakdown"), "POST", { taskId: t.id })));
  await mode("ok");
  assert.deepEqual(burst.map((r) => r.status).sort(), [201, 429, 429]);
  assert.ok(burst.filter((r) => r.status === 429).every((r) => reasonOf(r) === "AI_QUOTA_EXCEEDED"));
  const s = await H.ok(Z.c, AI(Z, "/status"));
  assert.equal(s.usage.monthRequests, FREE_REQUESTS);
  // Text input degrades to the rules parser instead of failing.
  const parsed = await H.ok(Z.c, AI(Z, "/parse"), "POST", { text: "Созвон завтра в 10:00", timeZone: TZ }, 201);
  assert.equal(parsed.source, "RULES");
  assert.ok(parsed.notes.some((n) => /Лимит ИИ исчерпан/.test(n)));
});

test("fix 1: provider error and timeout release the reservation (0 tokens/cost) so quota is available again", async () => {
  const W = await H.register(base);
  const t = await task(W, { title: "Ошибка провайдера" });
  const m = await measureReservation(W, t.id);
  // Room for exactly ONE reservation: a leaked reservation would block the next call.
  await seed(W, { inputTokens: FREE_TOKENS - used(await rows(W)) - Math.floor(1.5 * m.tokens) });
  await mode("fail-always");
  const down = await W.c.call(AI(W, "/breakdown"), "POST", { taskId: t.id });
  assert.equal(reasonOf(down), "AI_UNAVAILABLE");
  let last = (await rows(W)).at(-1);
  assert.deepEqual([last.status, last.errorCode, last.inputTokens, last.outputTokens, Number(last.costUsd)], ["FAILED", "UNAVAILABLE", 0, 0, 0]);
  await mode("ok", 4000); // > AI_TIMEOUT_MS (3000), no retries
  const slow = await W.c.call(AI(W, "/breakdown"), "POST", { taskId: t.id });
  assert.equal(reasonOf(slow), "AI_TIMEOUT");
  last = (await rows(W)).at(-1);
  assert.deepEqual([last.status, last.errorCode, last.inputTokens, Number(last.costUsd)], ["FAILED", "TIMEOUT", 0, 0]);
  await mode("ok");
  await H.ok(W.c, AI(W, "/breakdown"), "POST", { taskId: t.id }, 201);
  assert.equal((await rows(W)).filter((r) => r.status === "PENDING").length, 0);
});

test("fix 1: a hung reservation stops counting after the TTL, is released, and a late answer still records usage", async () => {
  const V = await H.register(base);
  const t = await task(V, { title: "Зависший запрос" });
  await mode("ok");
  // A live (fresh) reservation that holds almost the whole quota blocks new calls…
  const live = await seed(V, { status: "PENDING", provider: "openai-compatible", inputTokens: FREE_TOKENS - 100, costUsd: "1" });
  const blocked = await V.c.call(AI(V, "/breakdown"), "POST", { taskId: t.id });
  assert.equal(reasonOf(blocked), "AI_QUOTA_EXCEEDED");
  // …but the same reservation abandoned 10 minutes ago (crashed/hung request) no longer does.
  const old = new Date(Date.now() - 10 * 60_000);
  await H.scoped(V.org, V.user.id, (tx) => tx.aIUsage.update({ where: { id: live.id }, data: { createdAt: old, costUsd: "39.99" } }));
  const before = await H.ok(V.c, AI(V, "/status"));
  assert.ok(before.usage.monthTokens < 1000, "stale reservation is not shown as used");
  await H.ok(V.c, AI(V, "/breakdown"), "POST", { taskId: t.id }, 201);
  const released = (await rows(V)).find((r) => r.id === live.id);
  assert.deepEqual([released.status, released.errorCode, released.inputTokens, Number(released.costUsd)], ["FAILED", RESERVATION_EXPIRED, 0, 0]);
  // The provider finally answers for the hung request: actual usage is recorded, exactly once.
  const late = { ok: true, inputTokens: 120, outputTokens: 30, model: "stub-model-1", latencyMs: 600000, attempts: 1 };
  assert.equal(await H.scoped(V.org, V.user.id, (tx) => usageService.finish(tx, V.org, live.id, late)), true);
  assert.equal(await H.scoped(V.org, V.user.id, (tx) => usageService.finish(tx, V.org, live.id, late)), false, "idempotent");
  const recorded = (await rows(V)).find((r) => r.id === live.id);
  assert.deepEqual([recorded.status, recorded.inputTokens, recorded.outputTokens], ["SUCCEEDED", 120, 30]);
  // Tenant isolation: another organization's context cannot finalize or see this row (RLS).
  const O = await H.register(base);
  assert.equal(await H.scoped(O.org, O.user.id, (tx) => usageService.finish(tx, V.org, live.id, late)), false);
  assert.equal(await H.scoped(O.org, O.user.id, (tx) => tx.aIUsage.count({ where: { id: live.id } })), 0);
});

// ------------------------------------------------------------------------------------------ fix 3
async function setupPlanner() {
  const P = await H.register(base);
  const ws = await H.ok(P.c, `organizations/${P.org}/workspaces`, "POST", { name: "Plan " + randomUUID().slice(0, 6), visibility: "ORGANIZATION" }, 201);
  return { P, ws };
}
const plan = (P, ws) => H.ok(P.c, AI(P, "/daily-plan"), "POST", { date: localDate(1), timeZone: TZ, workspaceId: ws.id, workday: { start: "09:00", end: "18:00" } }, 201);
const blockOf = (s, t) => {
  const b = s.actions.find((a) => a.type === "SCHEDULE_BLOCK" && a.taskId === t.id);
  assert.ok(b, "plan contains a block for " + t.title);
  return b;
};
const eventsWith = async (P, title) => {
  const from = new Date(Date.now() - 86400000).toISOString(), to = new Date(Date.now() + 4 * 86400000).toISOString();
  const items = await H.ok(P.c, `organizations/${P.org}/calendar/items?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&timeZone=${TZ}`);
  return items.data.filter((i) => i.title === title).length;
};
const apply = (P, s, ids) => P.c.call(AI(P, `/suggestions/${s.id}/apply`), "POST", { actions: ids.map((id) => ({ id })) });
const soon = () => new Date(Date.now() + 3 * 86400000).toISOString();

test("fix 3: SCHEDULE_BLOCK carries the task version; unchanged task → applied", async () => {
  const { P, ws } = await setupPlanner();
  const t = await task(P, { title: "Блок без изменений", priority: "HIGH", dueAt: soon() });
  const s = await plan(P, ws);
  const b = blockOf(s, t);
  assert.equal(b.taskVersion, t.version);
  const r = await apply(P, s, [b.id]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.results[0].resourceType, "CalendarEvent");
  assert.equal(await eventsWith(P, b.title), 1);
});

test("fix 3: task edited after planning → 409 AI_STALE, nothing created, suggestion stays PENDING", async () => {
  const { P, ws } = await setupPlanner();
  const t = await task(P, { title: "Блок изменён", priority: "HIGH", dueAt: soon() });
  const s = await plan(P, ws);
  const b = blockOf(s, t);
  await H.ok(P.c, `organizations/${P.org}/tasks/${t.id}`, "PATCH", { version: t.version, dueAt: new Date(Date.now() + 5 * 86400000).toISOString() });
  const r = await apply(P, s, [b.id]);
  assert.equal(r.status, 409);
  assert.equal(reasonOf(r), "AI_STALE");
  assert.match(r.data.error.message, /изменилась/);
  assert.equal(await eventsWith(P, b.title), 0);
  assert.equal((await H.ok(P.c, AI(P, `/suggestions/${s.id}`))).status, "PENDING");
});

test("fix 3: task completed (or canceled) after planning → 409 AI_STALE with a clear message", async () => {
  const { P, ws } = await setupPlanner();
  const t = await task(P, { title: "Блок завершён", priority: "HIGH", dueAt: soon() });
  const c = await task(P, { title: "Блок отменён", priority: "HIGH", dueAt: soon() });
  const s = await plan(P, ws);
  const b = blockOf(s, t), bc = blockOf(s, c);
  await H.ok(P.c, `organizations/${P.org}/tasks/${t.id}`, "PATCH", { version: t.version, status: "DONE" });
  await H.ok(P.c, `organizations/${P.org}/tasks/${c.id}`, "PATCH", { version: c.version, status: "CANCELED" });
  for (const x of [b, bc]) {
    const r = await apply(P, s, [x.id]);
    assert.equal(r.status, 409);
    assert.equal(reasonOf(r), "AI_STALE");
    assert.match(r.data.error.message, /завершена или отменена/);
    assert.equal(await eventsWith(P, x.title), 0);
  }
});

test("fix 3: task deleted after planning → 409 AI_STALE; legacy block without a version is never applied blindly", async () => {
  const { P, ws } = await setupPlanner();
  const t = await task(P, { title: "Блок удалён", priority: "HIGH", dueAt: soon() });
  const k = await task(P, { title: "Блок старого формата", priority: "HIGH", dueAt: soon() });
  const s = await plan(P, ws);
  const b = blockOf(s, t), bk = blockOf(s, k);
  assert.equal((await P.c.call(`organizations/${P.org}/tasks/${t.id}`, "DELETE", { version: t.version })).status, 200);
  const r = await apply(P, s, [b.id]);
  assert.equal(r.status, 409);
  assert.equal(reasonOf(r), "AI_STALE");
  assert.match(r.data.error.message, /удалена или больше недоступна/);
  assert.equal(await eventsWith(P, b.title), 0);
  // A suggestion stored before the fix has no taskVersion → cannot be verified → stale, not applied.
  await H.scoped(P.org, P.user.id, async (tx) => {
    const row = await tx.aiSuggestion.findFirst({ where: { id: s.id } });
    const actions = row.actions.map((a) => {
      if (a.id !== bk.id) return a;
      const { taskVersion: _v, ...legacy } = a;
      void _v;
      return legacy;
    });
    await tx.aiSuggestion.update({ where: { id: s.id }, data: { actions } });
  });
  const legacy = await apply(P, s, [bk.id]);
  assert.equal(reasonOf(legacy), "AI_STALE");
  assert.equal(await eventsWith(P, bk.title), 0);
});

test("fix 3: several actions in one suggestion are atomic — one stale block rolls back all of them", async () => {
  const { P, ws } = await setupPlanner();
  const a = await task(P, { title: "Атомарность A", priority: "URGENT", dueAt: soon() });
  const b = await task(P, { title: "Атомарность B", priority: "HIGH", dueAt: soon() });
  const c = await task(P, { title: "Атомарность C", priority: "MEDIUM", dueAt: soon() });
  const s = await plan(P, ws);
  const [ba, bb, bc] = [blockOf(s, a), blockOf(s, b), blockOf(s, c)];
  // The LAST action is stale: the first two would already have created events without atomicity.
  await H.ok(P.c, `organizations/${P.org}/tasks/${c.id}`, "PATCH", { version: c.version, title: "Атомарность C (изменена)" });
  const r = await apply(P, s, [ba.id, bb.id, bc.id]);
  assert.equal(r.status, 409);
  assert.equal(reasonOf(r), "AI_STALE");
  for (const x of [ba, bb, bc]) assert.equal(await eventsWith(P, x.title), 0, "rolled back: " + x.title);
  assert.equal((await H.ok(P.c, AI(P, `/suggestions/${s.id}`))).status, "PENDING");
  // Without the stale one, the remaining actions apply together.
  const ok = await apply(P, s, [ba.id, bb.id]);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.results.length, 2);
  for (const x of [ba, bb]) assert.equal(await eventsWith(P, x.title), 1);
  const audit = await H.scoped(P.org, P.user.id, (tx) => tx.auditLog.count({ where: { organizationId: P.org, action: "ai.suggestion.applied", resourceId: s.id } }));
  assert.equal(audit, 1, "exactly one audit entry, for the successful apply");
});
