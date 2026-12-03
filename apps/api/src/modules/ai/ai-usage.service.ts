import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { aiPlanLimits, type AiFeature, type AiPlanLimits } from "@taskflow/shared";
import type { AuthorizedMembership } from "../../database/tenant-database.service";
import { teamError } from "../organizations/team-http";

type Tx = Prisma.TransactionClient;
export const RULES_PROVIDER = "rules";
type Plan = keyof typeof aiPlanLimits;
const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** Usage rows that still hold quota: finished calls plus reservations that have not gone stale. */
type Live = Prisma.AIUsageWhereInput;
export type AiReservationEstimate = { inputTokens: number; outputTokens: number };
/** Error code of a reservation released by the stale-reservation sweep (hung/crashed request). */
export const RESERVATION_EXPIRED = "RESERVATION_EXPIRED";
/**
 * Conservative token estimate of a prompt for RESERVATION only (never billed): ~3 UTF-8 bytes per
 * token over-estimates both Latin (~4 chars/token) and Cyrillic (2 bytes/char, ~2–3 chars/token).
 */
export const reservationInputTokens = (prompt: { system: string; user: string }) =>
  Math.ceil(Buffer.byteLength(prompt.system + prompt.user, "utf8") / 3) + 16;

/**
 * PHASE9 usage tracking, plan quotas and cost controls on the EXISTING AIUsage table.
 *
 * Reservation model (PHASE9 audit fix 1):
 * - reserve() runs under a per-organization advisory lock (serializes reservations of one tenant)
 *   and inserts a PENDING row that already carries the EXPECTED usage: estimated input tokens of
 *   the real prompt + the hard output cap (AI_MAX_OUTPUT_TOKENS) and their expected cost.
 * - Every check counts finished usage PLUS the reservations of in-flight requests, so N parallel
 *   requests can never overshoot the monthly request/token quota, the member daily limit or the
 *   monthly budget: a request is admitted only if its own estimate still fits.
 * - finish() replaces the estimate with the provider-reported usage (SUCCEEDED) or the actual
 *   usage of a failed call (FAILED; 0 when nothing was consumed), releasing the remainder.
 * - A reservation older than AI_RESERVATION_TTL_SECONDS (hung or crashed request) stops counting
 *   immediately and is released (FAILED/RESERVATION_EXPIRED, 0 tokens/cost) by the next reserve();
 *   a late provider answer still records its actual usage on that row.
 * Rule-based features are recorded as provider "rules" for usage visibility but never count.
 */
@Injectable()
export class AiUsageService {
  constructor(private readonly config: ConfigService) {}
  async plan(tx: Tx, org: string): Promise<Plan> {
    const s = await tx.subscription.findFirst({
      where: { organizationId: org },
      select: { plan: true, status: true },
    });
    return s && (s.status === "ACTIVE" || s.status === "TRIALING") ? s.plan : "FREE";
  }
  reservationTtlMs() {
    return this.config.getOrThrow<number>("AI_RESERVATION_TTL_SECONDS") * 1000;
  }
  /** Reservation cut-off: PENDING rows created before it are stale and hold no quota. */
  private cutoff(now: Date) {
    return new Date(now.getTime() - this.reservationTtlMs());
  }
  private live(org: string, now: Date, statuses: ("SUCCEEDED" | "FAILED")[]): Live {
    return {
      organizationId: org,
      provider: { not: RULES_PROVIDER },
      OR: [{ status: { in: statuses } }, { status: "PENDING", createdAt: { gte: this.cutoff(now) } }],
    };
  }
  async snapshot(tx: Tx, org: string, m: AuthorizedMembership, now = new Date()) {
    const plan = await this.plan(tx, org);
    // Requests/tokens: successful calls + live reservations (failed calls do not consume quota).
    const counted = this.live(org, now, ["SUCCEEDED"]);
    const [month, today, spend, reserved] = await Promise.all([
      tx.aIUsage.aggregate({
        where: { ...counted, createdAt: { gte: monthStart(now) } },
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true },
      }),
      tx.aIUsage.count({ where: { AND: [counted, { actorMemberId: m.id, createdAt: { gte: dayStart(now) } }] } }),
      // Spend: every finished call that cost money (failed calls can still bill tokens) + live reservations.
      tx.aIUsage.aggregate({
        where: { AND: [this.live(org, now, ["SUCCEEDED", "FAILED"]), { createdAt: { gte: monthStart(now) } }] },
        _sum: { costUsd: true },
      }),
      tx.aIUsage.aggregate({
        where: { organizationId: org, provider: { not: RULES_PROVIDER }, status: "PENDING", createdAt: { gte: this.cutoff(now) } },
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true, costUsd: true },
      }),
    ]);
    return {
      plan,
      limits: aiPlanLimits[plan] as AiPlanLimits,
      monthRequests: month._count._all,
      monthTokens: (month._sum.inputTokens ?? 0) + (month._sum.outputTokens ?? 0),
      memberTodayRequests: today,
      spentUsd: Number(spend._sum.costUsd ?? 0),
      /** Part of the numbers above held by in-flight requests (estimates, replaced on finish). */
      reserved: {
        requests: reserved._count._all,
        tokens: (reserved._sum.inputTokens ?? 0) + (reserved._sum.outputTokens ?? 0),
        costUsd: Number(reserved._sum.costUsd ?? 0),
      },
    };
  }
  budgetCap() {
    return this.config.getOrThrow<number>("AI_MONTHLY_BUDGET_USD");
  }
  /** Releases stale reservations of one organization (caller holds the advisory lock). */
  async releaseStale(tx: Tx, org: string, now = new Date()) {
    const r = await tx.aIUsage.updateMany({
      where: { organizationId: org, provider: { not: RULES_PROVIDER }, status: "PENDING", createdAt: { lt: this.cutoff(now) } },
      data: { status: "FAILED", errorCode: RESERVATION_EXPIRED, inputTokens: 0, outputTokens: 0, costUsd: new Prisma.Decimal(0) },
    });
    return r.count;
  }
  /**
   * Reserve one model call with its expected tokens/cost, or throw 429 with a precise reason.
   * Caller holds the tenant tx; the advisory lock is released at commit/rollback (no leak).
   */
  async reserve(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    feature: AiFeature,
    provider: string,
    model: string,
    estimate: AiReservationEstimate,
  ) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('taskflow:ai-usage:' || ${org}))::text`;
    const now = new Date();
    await this.releaseStale(tx, org, now);
    const inputTokens = Math.max(0, Math.ceil(estimate.inputTokens)),
      outputTokens = Math.max(0, Math.ceil(estimate.outputTokens));
    const expectedCost = this.cost(inputTokens, outputTokens);
    const s = await this.snapshot(tx, org, m, now);
    if (s.monthRequests + 1 > s.limits.monthlyRequests || s.monthTokens + inputTokens + outputTokens > s.limits.monthlyTokens)
      throw teamError(429, "Лимит ИИ-запросов организации на этот месяц исчерпан", "AI_QUOTA_EXCEEDED");
    if (s.memberTodayRequests >= s.limits.memberDailyRequests)
      throw teamError(429, "Ваш дневной лимит ИИ-запросов исчерпан. Попробуйте завтра.", "AI_MEMBER_QUOTA_EXCEEDED");
    const cap = this.budgetCap();
    if (cap > 0 && s.spentUsd + Number(expectedCost) > cap)
      throw teamError(429, "Месячный бюджет на ИИ для организации исчерпан", "AI_BUDGET_EXCEEDED");
    return tx.aIUsage.create({
      data: {
        organizationId: org,
        actorMemberId: m.id,
        provider,
        model,
        feature,
        requestId: randomUUID(),
        status: "PENDING",
        inputTokens,
        outputTokens,
        costUsd: expectedCost,
      },
      select: { id: true },
    });
  }
  cost(inputTokens: number, outputTokens: number) {
    const input = this.config.getOrThrow<number>("AI_INPUT_COST_PER_1K_USD");
    const output = this.config.getOrThrow<number>("AI_OUTPUT_COST_PER_1K_USD");
    return new Prisma.Decimal(((inputTokens * input + outputTokens * output) / 1000).toFixed(8));
  }
  /**
   * Replaces the reservation with the actual outcome. Also applies to a reservation the sweep
   * already released (late answer after a hang), so real provider usage is never lost.
   * Returns false when the row was already finalized (idempotent).
   */
  async finish(
    tx: Tx,
    org: string,
    id: string,
    result: { ok: boolean; inputTokens?: number; outputTokens?: number; model?: string; latencyMs: number; attempts: number; errorCode?: string },
  ) {
    const inputTokens = result.inputTokens ?? 0,
      outputTokens = result.outputTokens ?? 0;
    const r = await tx.aIUsage.updateMany({
      where: { id, organizationId: org, OR: [{ status: "PENDING" }, { status: "FAILED", errorCode: RESERVATION_EXPIRED }] },
      data: {
        status: result.ok ? "SUCCEEDED" : "FAILED",
        inputTokens,
        outputTokens,
        costUsd: this.cost(inputTokens, outputTokens),
        latencyMs: result.latencyMs,
        attempts: result.attempts,
        errorCode: result.errorCode ?? null,
        ...(result.model ? { model: result.model } : {}),
      },
    });
    return r.count === 1;
  }
  /** Rule-based feature run: recorded for visibility, zero tokens/cost, never counted in quotas. */
  async recordRules(tx: Tx, org: string, m: AuthorizedMembership, feature: AiFeature, latencyMs: number) {
    return tx.aIUsage.create({
      data: {
        organizationId: org,
        actorMemberId: m.id,
        provider: RULES_PROVIDER,
        model: RULES_PROVIDER,
        feature,
        requestId: randomUUID(),
        status: "SUCCEEDED",
        latencyMs,
      },
      select: { id: true },
    });
  }
  /** OWNER/ADMIN report for the current month: per feature/status, tokens and cost. No content. */
  async report(tx: Tx, org: string, now = new Date()) {
    const rows = await tx.aIUsage.groupBy({
      by: ["feature", "provider", "status"],
      where: { organizationId: org, createdAt: { gte: monthStart(now) } },
      _count: { _all: true },
      _sum: { inputTokens: true, outputTokens: true, costUsd: true },
      orderBy: [{ feature: "asc" }, { provider: "asc" }, { status: "asc" }],
    });
    return {
      since: monthStart(now).toISOString(),
      rows: rows.map((r) => ({
        feature: r.feature,
        source: r.provider === RULES_PROVIDER ? "RULES" : "MODEL",
        status: r.status,
        requests: r._count._all,
        inputTokens: r._sum.inputTokens ?? 0,
        outputTokens: r._sum.outputTokens ?? 0,
        costUsd: Number(r._sum.costUsd ?? 0),
      })),
    };
  }
}
