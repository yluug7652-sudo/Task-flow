import { z } from "zod";

/**
 * PHASE9 provider adapter abstraction. The rest of the AI module only sees `AiProvider`; switching
 * vendors means adding one adapter. Adapters MUST: keep the key server-side, bound time (per-attempt
 * timeout + overall deadline), retry only transient failures, cap response size and never log
 * prompts, outputs or credentials.
 */
export type AiCompletionRequest = { system: string; user: string; maxOutputTokens: number };
export type AiCompletion = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  attempts: number;
};
export type AiProviderErrorCode = "TIMEOUT" | "UNAVAILABLE" | "RATE_LIMITED" | "REJECTED" | "BAD_RESPONSE";
export class AiProviderError extends Error {
  constructor(
    readonly code: AiProviderErrorCode,
    readonly attempts: number,
  ) {
    super("AI provider error: " + code);
    this.name = "AiProviderError";
  }
}
export interface AiProvider {
  readonly id: string;
  readonly model: string;
  complete(request: AiCompletionRequest): Promise<AiCompletion>;
}

const completionSchema = z.object({
  model: z.string().max(200).optional(),
  choices: z
    .array(z.object({ message: z.object({ content: z.string().max(100_000).nullable() }) }))
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative().optional(),
      completion_tokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});
/** Hard cap on bytes actually READ from a provider response body (PHASE9 audit fix 2). */
export const MAX_RESPONSE_BYTES = 256 * 1024;
/** Body exceeded the byte cap or was not valid UTF-8: a provider/content problem, never retried. */
export class ResponseBodyRejected extends Error {}
/**
 * Streams a response body into memory, never holding more than `limit` bytes: reading stops as soon
 * as the running total exceeds the limit and the rest of the stream is cancelled (the socket is
 * released instead of draining a huge or endless body). A hung stream is bounded by `signal`: on
 * abort the reader is cancelled and the abort reason (TimeoutError) is rethrown. The lock on the
 * stream is always released. Exactly `limit` bytes is accepted.
 */
export async function readBodyCapped(response: Response, limit: number, signal?: AbortSignal): Promise<string> {
  const body = response.body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let settled = false;
  const cancel = (reason?: unknown) => reader.cancel(reason).catch(() => undefined);
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      // Reject first: cancelling resolves a pending read() with done=true, which must not win the race.
      reject(signal?.reason ?? new DOMException("The operation was aborted", "AbortError"));
      void cancel(signal?.reason);
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
  aborted.catch(() => undefined);
  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
      const { value, done } = await Promise.race([aborted, reader.read()]);
      if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        // Not awaited: cancel() of a tee'd/cloned body only settles once every branch is cancelled.
        void cancel("response too large");
        throw new ResponseBodyRejected("too large");
      }
      chunks.push(value);
    }
    settled = true;
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    if (!settled) void cancel();
    try {
      reader.releaseLock();
    } catch {
      /* a pending read on a cancelled stream: nothing left to release */
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, total));
  } catch {
    throw new ResponseBodyRejected("not utf-8");
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Rough token estimate (~4 chars/token) used only when a provider omits usage numbers. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/** OpenAI-compatible Chat Completions adapter (OpenAI, Azure-compatible gateways, local LLM servers). */
export class OpenAiCompatibleProvider implements AiProvider {
  readonly id = "openai-compatible";
  constructor(
    private readonly options: {
      baseUrl: string;
      apiKey: string;
      model: string;
      timeoutMs: number;
      totalTimeoutMs: number;
      maxRetries: number;
      fetchImpl?: typeof fetch;
    },
  ) {}
  get model() {
    return this.options.model;
  }
  async complete(request: AiCompletionRequest): Promise<AiCompletion> {
    const { baseUrl, apiKey, model, timeoutMs, totalTimeoutMs, maxRetries } = this.options;
    const doFetch = this.options.fetchImpl ?? fetch;
    const deadline = Date.now() + totalTimeoutMs;
    const url = baseUrl.replace(/\/+$/, "") + "/chat/completions";
    let last: AiProviderErrorCode = "UNAVAILABLE";
    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining < 250) throw new AiProviderError(last === "UNAVAILABLE" ? "TIMEOUT" : last, attempt - 1);
      let retryable = true;
      try {
        // One signal bounds the whole attempt: connect, headers AND body streaming.
        const signal = AbortSignal.timeout(Math.min(timeoutMs, remaining));
        const response = await doFetch(url, {
          method: "POST",
          redirect: "error",
          signal,
          headers: { authorization: "Bearer " + apiKey, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            max_tokens: request.maxOutputTokens,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: request.system },
              { role: "user", content: request.user },
            ],
          }),
        });
        if (response.status === 429 || response.status >= 500) {
          last = response.status === 429 ? "RATE_LIMITED" : "UNAVAILABLE";
          void response.body?.cancel().catch(() => undefined); // discarded unread; never awaited (tee-safe)
        } else if (!response.ok) {
          // 4xx: wrong key/model/request. Retrying cannot help; the status is the only thing kept.
          void response.body?.cancel().catch(() => undefined); // discarded unread; never awaited (tee-safe)
          retryable = false;
          last = "REJECTED";
        } else {
          let raw: string;
          try {
            raw = await readBodyCapped(response, MAX_RESPONSE_BYTES, signal);
          } catch (e) {
            // Oversized or not UTF-8 → BAD_RESPONSE (not retried); the partial body is discarded.
            if (e instanceof ResponseBodyRejected) throw new AiProviderError("BAD_RESPONSE", attempt);
            throw e; // timeout/abort/network while streaming → classified (and retried) below
          }
          let parsed: z.infer<typeof completionSchema>;
          try {
            parsed = completionSchema.parse(JSON.parse(raw));
          } catch {
            throw new AiProviderError("BAD_RESPONSE", attempt);
          }
          const text = parsed.choices[0]!.message.content ?? "";
          if (!text.trim()) throw new AiProviderError("BAD_RESPONSE", attempt);
          return {
            text,
            inputTokens: parsed.usage?.prompt_tokens ?? estimateTokens(request.system + request.user),
            outputTokens: parsed.usage?.completion_tokens ?? estimateTokens(text),
            model: (parsed.model ?? model).slice(0, 100),
            attempts: attempt,
          };
        }
      } catch (e) {
        if (e instanceof AiProviderError) throw e;
        last = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "TIMEOUT" : "UNAVAILABLE";
      }
      if (!retryable || attempt > maxRetries) throw new AiProviderError(last, attempt);
      const backoff = Math.min(2000, 300 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 100);
      if (Date.now() + backoff >= deadline) throw new AiProviderError(last, attempt);
      await sleep(backoff);
    }
    throw new AiProviderError(last, maxRetries + 1);
  }
}

export function createAiProvider(env: {
  AI_PROVIDER: "none" | "openai-compatible";
  AI_BASE_URL?: string;
  AI_API_KEY?: string;
  AI_MODEL?: string;
  AI_TIMEOUT_MS: number;
  AI_TOTAL_TIMEOUT_MS: number;
  AI_MAX_RETRIES: number;
}): AiProvider | null {
  if (env.AI_PROVIDER === "none" || !env.AI_BASE_URL || !env.AI_API_KEY || !env.AI_MODEL) return null;
  return new OpenAiCompatibleProvider({
    baseUrl: env.AI_BASE_URL,
    apiKey: env.AI_API_KEY,
    model: env.AI_MODEL,
    timeoutMs: env.AI_TIMEOUT_MS,
    totalTimeoutMs: env.AI_TOTAL_TIMEOUT_MS,
    maxRetries: env.AI_MAX_RETRIES,
  });
}
