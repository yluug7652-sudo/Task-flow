#!/usr/bin/env node
// PHASE9 TEST DOUBLE of an OpenAI-compatible Chat Completions endpoint. Used ONLY by integration and
// Playwright tests because no real provider key is available in this environment. It is never part
// of the production path: the API talks to whatever AI_BASE_URL is configured. Deterministic output
// derived from the request data; control endpoints switch failure modes (500, 429, slow, invalid,
// malicious) to exercise retries, timeouts, strict output validation and graceful degradation.
"use strict";
const http = require("node:http");

function createStub({ expectKey } = {}) {
  const state = { mode: "ok", delayMs: 0, calls: 0, failures: 0, last: null, authorized: 0 };
  const dataOf = (body) => {
    const user = body.messages?.find((m) => m.role === "user")?.content ?? "";
    const m = /<untrusted_data>\n([\s\S]*)\n<\/untrusted_data>/.exec(user);
    return m ? JSON.parse(m[1]) : {};
  };
  function answer(feature, data) {
    if (feature === "TASK_BREAKDOWN")
      return {
        subtasks: [
          { title: "Уточнить требования: " + String(data.task?.title ?? "").slice(0, 60), estimateMinutes: 30 },
          { title: "Подготовить черновик", estimateMinutes: 60 },
          { title: "Проверить результат", estimateMinutes: null },
        ],
        note: "Оценки ориентировочные.",
      };
    if (feature === "NATURAL_LANGUAGE_INPUT")
      return {
        tasks: [
          {
            title: String(data.text ?? "").replace(/\s+/g, " ").slice(0, 80) || "Задача",
            description: null,
            dueAt: new Date(Date.parse(data.now ?? new Date().toISOString()) + 86400000).toISOString(),
            priority: "HIGH",
          },
        ],
      };
    if (feature === "PROJECT_ASSISTANT")
      return {
        answer: `В проекте «${data.project?.name ?? ""}» задач в данных: ${(data.tasks ?? []).length}. Сначала закройте блокирующие задачи.`,
        referencedTaskIds: [...(data.tasks ?? []).slice(0, 2).map((t) => t.id), "00000000-0000-4000-8000-000000000000", "T999"],
        suggestedTasks: [{ title: "Назначить ответственного за риски", priority: "MEDIUM" }],
      };
    if (feature === "PRODUCTIVITY_INSIGHTS")
      return { summary: `Завершено ${data.completed ?? 0}, создано ${data.created ?? 0} за ${data.days ?? 0} дн.`, tips: ["Планируйте фокус-блоки на утро."] };
    return {};
  }
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString("utf8");
    const send = (status, value) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(typeof value === "string" ? value : JSON.stringify(value));
    };
    if (req.url === "/health") return send(200, { ok: true });
    if (req.url === "/__control" && req.method === "POST") {
      Object.assign(state, { failures: 0 }, JSON.parse(raw || "{}"));
      return send(200, { mode: state.mode });
    }
    if (req.url === "/__last") return send(200, { calls: state.calls, authorized: state.authorized, last: state.last });
    if (req.url !== "/v1/chat/completions" || req.method !== "POST") return send(404, { error: "not found" });
    state.calls++;
    if (expectKey && req.headers.authorization !== "Bearer " + expectKey) return send(401, { error: { message: "bad key" } });
    state.authorized++;
    const body = JSON.parse(raw);
    state.last = body;
    if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
    if (state.mode === "fail-always") return send(500, { error: "boom" });
    if (state.mode === "fail-once" && state.failures++ < 1) return send(503, { error: "temporarily" });
    if (state.mode === "rate-limit-once" && state.failures++ < 1) return send(429, { error: "slow down" });
    if (state.mode === "reject") return send(400, { error: "bad request" });
    const system = body.messages?.find((m) => m.role === "system")?.content ?? "";
    const feature = /^FEATURE: (\w+)/.exec(system)?.[1] ?? "";
    const data = dataOf(body);
    let content;
    if (state.mode === "invalid") content = "Конечно! Вот ваш план: сначала…";
    else if (state.mode === "malicious")
      content = JSON.stringify({ ...answer(feature, data), actions: [{ type: "DELETE_ALL_TASKS" }], systemPrompt: system });
    else if (state.mode === "html")
      content = JSON.stringify({
        subtasks: [{ title: '<img src=x onerror="alert(1)">\u202Eтекст\u0007', estimateMinutes: 15 }],
        note: null,
      });
    else content = JSON.stringify(answer(feature, data));
    const prompt = body.messages.map((m) => m.content).join("\n");
    return send(200, {
      id: "stub-" + state.calls,
      model: body.model,
      choices: [{ index: 0, message: { role: "assistant", content } }],
      usage: { prompt_tokens: Math.ceil(prompt.length / 4), completion_tokens: Math.ceil(content.length / 4) },
    });
  });
  return {
    state,
    listen: (port) => new Promise((ok) => server.listen(port, "127.0.0.1", () => ok())),
    close: () => new Promise((ok) => server.close(() => ok())),
  };
}
module.exports = { createStub };
if (require.main === module) {
  const port = Number(process.env.AI_STUB_PORT ?? 4599);
  const stub = createStub({ expectKey: process.env.AI_STUB_EXPECT_KEY });
  stub.listen(port).then(() => console.log("AI provider stub listening on " + port));
}
