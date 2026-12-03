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

/**
 * PHASE9 usage tracking, plan quotas and cost controls on the EXISTING AIUsage table.
 * Model calls are reserved (PENDING row) under a per-organization advisory lock, so concurrent
 * requests can never overshoot a quota; the row is finalized after the call (tokens, cost, latency).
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
  async snapshot(tx: Tx, org: string, m: AuthorizedMembership, now = new Date()) {
    const plan = await this.plan(tx, org);
    const model = { organizationId: org, provider: { not: RULES_PROVIDER }, status: { in: ["PENDING", "SUCCEEDED"] as ("PENDING" | "SUCCEEDED")[] } };
    const [month, today, spend] = await Promise.all([
      tx.aIUsage.aggregate({
        where: { ...model, createdAt: { gte: monthStart(now) } },
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true },
      }),
      tx.aIUsage.count({ where: { ...model, actorMemberId: m.id, createdAt: { gte: dayStart(now) } } }),
      tx.aIUsage.aggregate({
        where: { organizationId: org, provider: { not: RULES_PROVIDER }, createdAt: { gte: monthStart(now) } },
        _sum: { costUsd: true },
      }),
    ]);
    return {
      plan,
      limits: aiPlanLimits[plan] as AiPlanLimits,
      monthRequests: month._count._all,
      monthTokens: (month._sum.inputTokens ?? 0) + (month._sum.outputTokens ?? 0),
      memberTodayRequests: today,
      spentUsd: Number(spend._sum.costUsd ?? 0),
    };
  }
  budgetCap() {
    return this.config.getOrThrow<number>("AI_MONTHLY_BUDGET_USD");
  }
  /** Reserve one model call or throw 429 with a precise reason. Caller holds the tenant tx. */
  async reserve(tx: Tx, org: string, m: AuthorizedMembership, feature: AiFeature, provider: string, model: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('taskflow:ai-usage:' || ${org}))::text`;
    const s = await this.snapshot(tx, org, m);
    if (s.monthRequests >= s.limits.monthlyRequests || s.monthTokens >= s.limits.monthlyTokens)
      throw teamError(429, "Лимит ИИ-запросов организации на этот месяц исчерпан", "AI_QUOTA_EXCEEDED");
    if (s.memberTodayRequests >= s.limits.memberDailyRequests)
      throw teamError(429, "Ваш дневной лимит ИИ-запросов исчерпан. Попробуйте завтра.", "AI_MEMBER_QUOTA_EXCEEDED");
    const cap = this.budgetCap();
    if (cap > 0 && s.spentUsd >= cap)
      throw teamError(429, "Месячный бюджет на ИИ для организации исчерпан", "AI_BUDGET_EXCEEDED");
    return tx.aIUsage.create({
      data: { organizationId: org, actorMemberId: m.id, provider, model, feature, requestId: randomUUID(), status: "PENDING" },
      select: { id: true },
    });
  }
  cost(inputTokens: number, outputTokens: number) {
    const input = this.config.getOrThrow<number>("AI_INPUT_COST_PER_1K_USD");
    const output = this.config.getOrThrow<number>("AI_OUTPUT_COST_PER_1K_USD");
    return new Prisma.Decimal(((inputTokens * input + outputTokens * output) / 1000).toFixed(8));
  }
  async finish(
    tx: Tx,
    org: string,
    id: string,
    result: { ok: boolean; inputTokens?: number; outputTokens?: number; model?: string; latencyMs: number; attempts: number; errorCode?: string },
  ) {
    const inputTokens = result.inputTokens ?? 0,
      outputTokens = result.outputTokens ?? 0;
    await tx.aIUsage.updateMany({
      where: { id, organizationId: org, status: "PENDING" },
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
