// PHASE9 audit fix 2 (unit, no network): the provider adapter reads the HTTP body as a STREAM and
// never holds more than 256 KB; oversized/endless bodies are cancelled, hung bodies time out and are
// cancelled, error bodies are discarded unread. Also covers the fix-1 reservation estimate helper.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { OpenAiCompatibleProvider, AiProviderError, MAX_RESPONSE_BYTES, readBodyCapped } = require("../dist/modules/ai/ai-provider.js");
const { reservationInputTokens } = require("../dist/modules/ai/ai-usage.service.js");
const { environmentSchema } = require("../dist/config/environment.js");

const LIMIT = 256 * 1024;
const req = { system: "s", user: "u", maxOutputTokens: 100 };
const enc = new TextEncoder();
function provider(fetchImpl, extra = {}) {
  return new OpenAiCompatibleProvider({ baseUrl: "https://ai.example.test/v1", apiKey: "sk-test-secret", model: "m-1", timeoutMs: 200, totalTimeoutMs: 1500, maxRetries: 1, fetchImpl, ...extra });
}
/** A valid completion JSON padded with trailing whitespace to exactly `size` bytes. */
function completionOfSize(size) {
  const json = JSON.stringify({ model: "m-1", choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
  assert.ok(size >= json.length);
  return json + " ".repeat(size - json.length);
}
/** Instrumented stream: pushes `bytes` in `chunk`-sized pieces on demand; records pulls/cancel. */
function tracked(bytes, chunk = 16 * 1024) {
  const t = { pulled: 0, cancelled: false, reason: undefined, closed: false };
  let offset = 0;
  t.stream = new ReadableStream({
    pull(c) {
      if (offset >= bytes.length) {
        t.closed = true;
        return c.close();
      }
      const part = bytes.subarray(offset, offset + chunk);
      offset += part.length;
      t.pulled += part.length;
      c.enqueue(part);
    },
    cancel(reason) {
      t.cancelled = true;
      t.reason = reason;
    },
  }, { highWaterMark: 0 });
  return t;
}
const response = (stream, status = 200) => new Response(stream, { status, headers: { "content-type": "application/json" } });
const isCode = (code) => (e) => e instanceof AiProviderError && e.code === code;

test("limit constant is 256 KB", () => {
  assert.equal(MAX_RESPONSE_BYTES, LIMIT);
});

test("response below the limit, delivered in many small chunks, is parsed", async () => {
  const t = tracked(enc.encode(completionOfSize(10_000)), 1000);
  const r = await provider(async () => response(t.stream)).complete(req);
  assert.deepEqual(r, { text: '{"ok":true}', inputTokens: 3, outputTokens: 2, model: "m-1", attempts: 1 });
  assert.equal(t.pulled, 10_000);
  assert.equal(t.cancelled, false);
});

test("response of exactly 256 KB is accepted; 256 KB + 1 byte is BAD_RESPONSE without retry", async () => {
  const exact = tracked(enc.encode(completionOfSize(LIMIT)), 64 * 1024 - 7);
  const r = await provider(async () => response(exact.stream)).complete(req);
  assert.equal(r.text, '{"ok":true}');
  assert.equal(exact.pulled, LIMIT);
  let calls = 0;
  const over = tracked(enc.encode(completionOfSize(LIMIT + 1)), 64 * 1024 - 7);
  await assert.rejects(provider(async () => (++calls, response(over.stream))).complete(req), isCode("BAD_RESPONSE"));
  assert.equal(calls, 1, "oversized responses are not retried");
  assert.equal(over.cancelled, true, "the rest of the stream is cancelled");
});

test("a very large (endless) stream stops being read right after the limit and is cancelled", async () => {
  let pulled = 0, cancelled = false;
  const chunk = new Uint8Array(32 * 1024).fill(0x20);
  const endless = new ReadableStream({
    pull(c) {
      pulled += chunk.length;
      c.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  }, { highWaterMark: 0 });
  const started = Date.now();
  await assert.rejects(provider(async () => response(endless)).complete(req), (e) => {
    assert.ok(isCode("BAD_RESPONSE")(e));
    assert.ok(!String(e.message).includes("  "), "no body content in the error");
    return true;
  });
  assert.equal(cancelled, true);
  assert.ok(pulled <= LIMIT + 2 * chunk.length, "read at most limit + one chunk (+ one buffered), got " + pulled);
  assert.ok(Date.now() - started < 1000);
});

test("a hung stream (headers sent, body stalls) times out per attempt, is cancelled and retried", async () => {
  const keepAlive = setInterval(() => undefined, 1000); // AbortSignal.timeout timers are unref'd
  const streams = [];
  const fetchImpl = async () => {
    const s = { cancelled: false };
    s.stream = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode('{"model":"m-1","choices":['));
      },
      pull() {
        return new Promise(() => undefined); // never delivers the rest
      },
      cancel() {
        s.cancelled = true;
      },
    });
    streams.push(s);
    return response(s.stream);
  };
  const started = Date.now();
  try {
    await assert.rejects(provider(fetchImpl).complete(req), (e) => isCode("TIMEOUT")(e) && e.attempts === 2);
  } finally {
    clearInterval(keepAlive);
  }
  const took = Date.now() - started;
  assert.equal(streams.length, 2, "timeout while streaming is transient → one retry");
  assert.ok(streams.every((s) => s.cancelled), "each stalled body was cancelled");
  assert.ok(took >= 380 && took < 1500, "bounded by per-attempt timeout + deadline, got " + took);
});

test("resources are released: lock dropped after success, cancel on overflow/abort, invalid UTF-8 rejected", async () => {
  const ok = tracked(enc.encode("hello"), 2);
  const res = response(ok.stream);
  assert.equal(await readBodyCapped(res, 10), "hello");
  assert.equal(ok.stream.locked, false, "reader lock released after a full read");
  const big = tracked(enc.encode("x".repeat(100)), 10);
  await assert.rejects(readBodyCapped(response(big.stream), 25), (e) => e.name === "Error" || e instanceof Error);
  assert.equal(big.cancelled, true);
  assert.ok(big.pulled <= 40);
  assert.equal(big.stream.locked, false);
  const aborted = tracked(enc.encode("x".repeat(100)), 10);
  const ctl = new AbortController();
  ctl.abort(new DOMException("t", "TimeoutError"));
  await assert.rejects(readBodyCapped(response(aborted.stream), 1000, ctl.signal), (e) => e.name === "TimeoutError");
  assert.equal(aborted.cancelled, true);
  assert.equal(await readBodyCapped(new Response(null), 10), "");
  const bad = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
  await assert.rejects(provider(async () => response(tracked(bad).stream)).complete(req), isCode("BAD_RESPONSE"));
});

test("provider error bodies are never read or kept: cancelled unread, only the status class survives", async () => {
  for (const [status, code] of [[500, "UNAVAILABLE"], [429, "RATE_LIMITED"], [401, "REJECTED"]]) {
    const bodies = [];
    const fetchImpl = async () => {
      const t = tracked(enc.encode("PROVIDER-SECRET-ERROR-BODY ".repeat(20000)), 1024);
      bodies.push(t);
      return response(t.stream, status);
    };
    await assert.rejects(provider(fetchImpl, { maxRetries: 0 }).complete(req), (e) => {
      assert.equal(e.code, code);
      assert.ok(!JSON.stringify({ m: e.message, s: e.stack }).includes("PROVIDER-SECRET"));
      return true;
    });
    assert.ok(bodies.every((b) => b.cancelled && b.pulled <= 1024), "error body cancelled before being read");
  }
});

test("fix 1 helpers: reservation estimate over-estimates tokens; reservation TTL is configurable and bounded", () => {
  const latin = { system: "a".repeat(400), user: "b".repeat(400) };
  assert.ok(reservationInputTokens(latin) >= 800 / 4, "≥ ~4 chars/token");
  const cyr = { system: "п".repeat(400), user: "р".repeat(400) };
  assert.ok(reservationInputTokens(cyr) >= 800 / 2, "Cyrillic: ≥ ~2 chars/token");
  const baseEnv = { DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/db", REDIS_URL: "redis://127.0.0.1:6379", WEB_ORIGIN: "http://127.0.0.1:3000" };
  assert.equal(environmentSchema.parse(baseEnv).AI_RESERVATION_TTL_SECONDS, 300);
  assert.equal(environmentSchema.safeParse({ ...baseEnv, AI_RESERVATION_TTL_SECONDS: "30" }).success, false, "never below the max request deadline");
  assert.equal(environmentSchema.parse({ ...baseEnv, AI_RESERVATION_TTL_SECONDS: "120" }).AI_RESERVATION_TTL_SECONDS, 120);
});
