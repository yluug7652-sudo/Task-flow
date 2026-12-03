import { z } from "zod";

const int = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);
const money = (fallback: number) => z.coerce.number().min(0).max(1_000_000).default(fallback);
/**
 * PHASE9 AI provider settings. Secrets live ONLY in the API environment (never NEXT_PUBLIC, never sent
 * to the browser, never logged). AI_PROVIDER=none (default) keeps every model feature off; rule-based
 * features still work. Per-attempt timeout + bounded retries + an overall deadline below the BFF limit.
 */
export const aiEnvironment = z.object({
  AI_PROVIDER: z.enum(["none", "openai-compatible"]).default("none"),
  AI_BASE_URL: z.string().url().optional(),
  AI_API_KEY: z.string().min(8).max(4096).optional(),
  AI_MODEL: z.string().regex(/^[\w.:/-]{1,100}$/).optional(),
  AI_TIMEOUT_MS: int(1000, 60000, 10000),
  AI_TOTAL_TIMEOUT_MS: int(2000, 35000, 25000),
  AI_MAX_RETRIES: int(0, 3, 1),
  AI_MAX_OUTPUT_TOKENS: int(64, 4000, 1200),
  /** USD per 1K tokens; used for cost tracking and the organization monthly budget cap. */
  AI_INPUT_COST_PER_1K_USD: money(0),
  AI_OUTPUT_COST_PER_1K_USD: money(0),
  /** Monthly model spend cap per organization in USD; 0 disables the cap (plan quotas still apply). */
  AI_MONTHLY_BUDGET_USD: money(20),
  /** Model generations per user per minute (Redis), in addition to plan/member quotas. */
  AI_USER_RATE_LIMIT: int(1, 600, 10),
  AI_SUGGESTION_TTL_MINUTES: int(5, 10080, 1440),
  /**
   * PENDING usage reservations older than this stop holding quota/budget and are released
   * (hung/crashed requests). The minimum (60 s) is above the largest allowed AI_TOTAL_TIMEOUT_MS
   * (35 s), so a request that is still running inside its deadline is never released.
   */
  AI_RESERVATION_TTL_SECONDS: int(60, 3600, 300),
});
export type AiEnvironment = z.infer<typeof aiEnvironment>;
export function refineAiEnvironment(
  env: AiEnvironment & { NODE_ENV: string },
  ctx: z.RefinementCtx,
) {
  if (env.AI_PROVIDER === "none") return;
  if (!env.AI_BASE_URL || !env.AI_API_KEY || !env.AI_MODEL)
    ctx.addIssue({
      code: "custom",
      message: "AI_PROVIDER=openai-compatible requires AI_BASE_URL, AI_API_KEY and AI_MODEL",
    });
  else if (env.NODE_ENV === "production" && !env.AI_BASE_URL.startsWith("https://"))
    ctx.addIssue({ code: "custom", message: "Production AI_BASE_URL must use HTTPS" });
  if (env.AI_TIMEOUT_MS > env.AI_TOTAL_TIMEOUT_MS)
    ctx.addIssue({ code: "custom", message: "AI_TIMEOUT_MS must not exceed AI_TOTAL_TIMEOUT_MS" });
}
