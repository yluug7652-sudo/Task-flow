import { ForbiddenException, Injectable, NotFoundException, HttpException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  aiActionSchema,
  aiAssistantOutputSchema,
  aiBreakdownOutputSchema,
  aiInsightsOutputSchema,
  aiModelFeatures,
  aiParseOutputSchema,
  addLocalDays,
  calendarRangeSchema,
  computeInsights,
  defaultEstimateMinutes,
  detectInjectionSignals,
  freeIntervals,
  normalizeAiText,
  parseTaskText,
  placeTasks,
  priorityScore,
  suggestPriority,
  workdayWindow,
  type AiAction,
  type AiFeature,
  type AiInsights,
  type AiStatus,
  type AiSuggestionItem,
  type Interval,
} from "@taskflow/shared";
import { TenantDatabaseService, type AuthorizedMembership } from "../../database/tenant-database.service";
import { accessProject, projectScope } from "../projects/project-access";
import { TasksService } from "../tasks/tasks.service";
import { CalendarService } from "../calendar/calendar.service";
import { teamError } from "../organizations/team-http";
import { AiProviderError, createAiProvider, type AiProvider } from "./ai-provider";
import { buildPrompt, extractJson } from "./ai-prompts";
import { AiUsageService, reservationInputTokens } from "./ai-usage.service";

type Tx = Prisma.TransactionClient;
type M = AuthorizedMembership;
type Priority = "NONE" | "LOW" | "MEDIUM" | "HIGH" | "URGENT";
type Draft = {
  feature: AiFeature;
  source: "MODEL" | "RULES";
  model: string | null;
  summary: string;
  notes: string[];
  actions: AiAction[];
  injectionSignals: number;
  answer?: AiSuggestionItem["answer"];
};
const iso = (ms: number) => new Date(ms).toISOString();
const manager = (m: M) => m.role === "OWNER" || m.role === "ADMIN";
const open = { notIn: ["DONE", "CANCELED"] as ("DONE" | "CANCELED")[] };

/**
 * PHASE9 TASKFLOW AI orchestration. Every feature:
 *  1. authorizes and builds context INSIDE the tenant transaction using the existing access helpers
 *     (only resources the member can see; FORCE RLS underneath), then releases the transaction;
 *  2. calls the provider (model features) outside any DB transaction with timeout/retry/deadline;
 *  3. validates untrusted output strictly, re-binds ids to the accessible context and stores a
 *     PENDING suggestion. Nothing is changed until the owner applies selected actions (AiApplyService).
 */
@Injectable()
export class AiService {
  readonly provider: AiProvider | null;
  constructor(
    private readonly tenant: TenantDatabaseService,
    private readonly usage: AiUsageService,
    private readonly tasks: TasksService,
    private readonly calendar: CalendarService,
    private readonly config: ConfigService,
  ) {
    this.provider = createAiProvider({
      AI_PROVIDER: config.getOrThrow("AI_PROVIDER"),
      AI_BASE_URL: config.get("AI_BASE_URL"),
      AI_API_KEY: config.get("AI_API_KEY"),
      AI_MODEL: config.get("AI_MODEL"),
      AI_TIMEOUT_MS: config.getOrThrow("AI_TIMEOUT_MS"),
      AI_TOTAL_TIMEOUT_MS: config.getOrThrow("AI_TOTAL_TIMEOUT_MS"),
      AI_MAX_RETRIES: config.getOrThrow("AI_MAX_RETRIES"),
    });
  }
  run<T>(userId: string, org: string, work: (tx: Tx, m: M) => Promise<T>) {
    return this.tenant.withOrganization({ userId, organizationId: org }, work);
  }
  private log(entry: Record<string, unknown>) {
    // Content-free structured log: no prompt, output, titles, emails or credentials.
    console.log(JSON.stringify({ level: "info", scope: "ai", ...entry }));
  }

  // ------------------------------------------------------------------ guards & context helpers
  private async enabled(tx: Tx, org: string) {
    const o = await tx.organization.findFirst({ where: { id: org, deletedAt: null }, select: { aiEnabled: true, version: true } });
    if (!o) throw new NotFoundException();
    if (!o.aiEnabled) throw teamError(403, "ИИ-функции отключены администратором организации", "AI_DISABLED");
    return o;
  }
  private actor(m: M) {
    if (m.role === "GUEST") throw new ForbiddenException("Гостям недоступны ИИ-действия с задачами");
  }
  private requireProvider() {
    if (!this.provider)
      throw teamError(503, "Языковая модель не подключена. Доступны функции на правилах.", "AI_NOT_CONFIGURED");
    return this.provider;
  }
  /** Open tasks the member may act on: own/assigned standalone + accessible, non-archived projects. */
  /**
   * Reserves quota/budget for one model call with the EXPECTED usage of the exact prompt that
   * callModel() will send (estimated input tokens + the hard output cap), inside the caller's tx.
   */
  private async reserveModel(tx: Tx, org: string, m: M, feature: AiFeature, data: unknown) {
    const provider = this.requireProvider();
    const usage = await this.usage.reserve(tx, org, m, feature, provider.id, provider.model, {
      inputTokens: reservationInputTokens(buildPrompt(feature, data)),
      outputTokens: this.config.getOrThrow<number>("AI_MAX_OUTPUT_TOKENS"),
    });
    return usage.id;
  }
  private actionableTasks(org: string, m: M, projectId?: string): Prisma.TaskWhereInput {
    return {
      organizationId: org,
      deletedAt: null,
      status: open,
      ...(projectId ? { projectId } : { OR: [{ createdById: m.id }, { assigneeId: m.id }] }),
      AND: [
        {
          OR: [
            { projectId: null },
            { AND: [{ project: projectScope(org, m) }, { project: { archivedAt: null, workspace: { archivedAt: null } } }] },
          ],
        },
      ],
    };
  }
  private async writableProject(tx: Tx, org: string, m: M, projectId: string) {
    const p = await accessProject(tx, org, m, projectId);
    if (p.role === "VIEWER" || m.role === "GUEST") throw new ForbiddenException("Недостаточно прав в проекте");
    return p;
  }
  private dto(row: {
    id: string;
    feature: string;
    source: string;
    model: string | null;
    status: "PENDING" | "APPLIED" | "DISMISSED";
    summary: string;
    notes: Prisma.JsonValue;
    actions: Prisma.JsonValue;
    answer: Prisma.JsonValue | null;
    injectionSignals: number;
    appliedActionIds: Prisma.JsonValue;
    expiresAt: Date;
    createdAt: Date;
    appliedAt: Date | null;
  }): AiSuggestionItem {
    const actions = z.array(aiActionSchema).safeParse(row.actions);
    return {
      id: row.id,
      feature: row.feature as AiFeature,
      status: row.status,
      source: row.source === "MODEL" ? "MODEL" : "RULES",
      model: row.model,
      summary: row.summary,
      notes: z.array(z.string()).catch([]).parse(row.notes),
      injectionSignals: row.injectionSignals,
      actions: actions.success ? actions.data : [],
      appliedActionIds: z.array(z.string()).catch([]).parse(row.appliedActionIds),
      expired: row.status === "PENDING" && row.expiresAt.getTime() < Date.now(),
      requiresConfirmation: true,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      appliedAt: row.appliedAt?.toISOString() ?? null,
      answer: (row.answer as AiSuggestionItem["answer"]) ?? null,
    };
  }
  private async save(tx: Tx, org: string, m: M, draft: Draft, usageId: string | null) {
    const ttl = this.config.getOrThrow<number>("AI_SUGGESTION_TTL_MINUTES");
    const actions = z.array(aiActionSchema).max(50).parse(draft.actions);
    const row = await tx.aiSuggestion.create({
      data: {
        organizationId: org,
        actorMemberId: m.id,
        usageId,
        feature: draft.feature,
        source: draft.source,
        model: draft.model,
        summary: normalizeAiText(draft.summary, 1000),
        notes: draft.notes.slice(0, 12).map((n) => normalizeAiText(n, 300)),
        actions: actions as Prisma.InputJsonValue,
        answer: draft.answer ? (draft.answer as Prisma.InputJsonValue) : Prisma.DbNull,
        injectionSignals: draft.injectionSignals,
        expiresAt: new Date(Date.now() + ttl * 60_000),
      },
    });
    return this.dto(row);
  }
  /** Rule-based feature: compute + record + store in ONE tenant transaction. */
  private async rules(user: string, org: string, feature: AiFeature, build: (tx: Tx, m: M) => Promise<Draft>) {
    const started = Date.now();
    const item = await this.run(user, org, async (tx, m) => {
      await this.enabled(tx, org);
      this.actor(m);
      const draft = await build(tx, m);
      const usage = await this.usage.recordRules(tx, org, m, feature, Date.now() - started);
      return this.save(tx, org, m, draft, usage.id);
    });
    this.log({ feature, source: "RULES", status: "SUCCEEDED", latencyMs: Date.now() - started, actions: item.actions.length });
    return item;
  }
  /**
   * Model call outside the DB transaction. Records the outcome on the reserved AIUsage row and maps
   * provider failures to stable reasons; never leaks provider bodies or exception messages.
   */
  private async callModel<T>(
    user: string,
    org: string,
    feature: AiFeature,
    usageId: string,
    data: unknown,
    schema: z.ZodType<T>,
    signals: number,
  ): Promise<{ value: T; model: string }> {
    const provider = this.requireProvider();
    const prompt = buildPrompt(feature, data);
    const started = Date.now();
    const finish = async (r: Parameters<AiUsageService["finish"]>[3]) => {
      try {
        await this.run(user, org, (tx) => this.usage.finish(tx, org, usageId, r));
      } catch (e) {
        this.log({ level: "error", feature, event: "usage-finalize-failed", error: e instanceof Error ? e.name : "unknown" });
      }
      this.log({
        feature,
        source: "MODEL",
        provider: provider.id,
        model: r.model ?? provider.model,
        status: r.ok ? "SUCCEEDED" : "FAILED",
        errorCode: r.errorCode,
        latencyMs: r.latencyMs,
        attempts: r.attempts,
        inputTokens: r.inputTokens ?? 0,
        outputTokens: r.outputTokens ?? 0,
        injectionSignals: signals,
      });
    };
    let completion;
    try {
      completion = await provider.complete({
        ...prompt,
        maxOutputTokens: this.config.getOrThrow<number>("AI_MAX_OUTPUT_TOKENS"),
      });
    } catch (e) {
      const code = e instanceof AiProviderError ? e.code : "UNAVAILABLE";
      await finish({ ok: false, latencyMs: Date.now() - started, attempts: e instanceof AiProviderError ? e.attempts : 1, errorCode: code });
      if (code === "TIMEOUT") throw teamError(504, "Модель не ответила вовремя. Попробуйте ещё раз.", "AI_TIMEOUT");
      if (code === "BAD_RESPONSE") throw teamError(502, "Модель вернула некорректный ответ. Попробуйте ещё раз.", "AI_INVALID_OUTPUT");
      throw teamError(503, "Сервис модели сейчас недоступен. Попробуйте позже.", "AI_UNAVAILABLE");
    }
    const base = {
      latencyMs: Date.now() - started,
      attempts: completion.attempts,
      inputTokens: completion.inputTokens,
      outputTokens: completion.outputTokens,
      model: completion.model,
    };
    let value: T;
    try {
      value = schema.parse(extractJson(completion.text));
    } catch {
      await finish({ ...base, ok: false, errorCode: "INVALID_OUTPUT" });
      throw teamError(502, "Модель вернула ответ не по формату. Ничего не изменено.", "AI_INVALID_OUTPUT");
    }
    await finish({ ...base, ok: true });
    return { value, model: completion.model };
  }
  private async persist(user: string, org: string, draft: Draft, usageId: string | null) {
    return this.run(user, org, (tx, m) => this.save(tx, org, m, draft, usageId));
  }

  // ------------------------------------------------------------------ status / settings / usage
  async status(user: string, org: string): Promise<AiStatus> {
    return this.run(user, org, async (tx, m) => {
      const o = await tx.organization.findFirst({ where: { id: org }, select: { aiEnabled: true, version: true } });
      if (!o) throw new NotFoundException();
      const s = await this.usage.snapshot(tx, org, m);
      const cap = this.usage.budgetCap();
      const model = !!this.provider && o.aiEnabled;
      const features = {
        TASK_BREAKDOWN: { available: model, source: "MODEL" },
        NATURAL_LANGUAGE_INPUT: { available: o.aiEnabled, source: model ? "MODEL_WITH_RULES_FALLBACK" : "RULES" },
        PROJECT_ASSISTANT: { available: model, source: "MODEL" },
        PRODUCTIVITY_INSIGHTS: { available: true, source: model ? "MODEL_WITH_RULES_FALLBACK" : "RULES" },
        SMART_SCHEDULING: { available: o.aiEnabled, source: "RULES" },
        PRIORITY_ASSISTANT: { available: o.aiEnabled, source: "RULES" },
        DAILY_PLANNING: { available: o.aiEnabled, source: "RULES" },
      } as AiStatus["features"];
      return {
        enabled: o.aiEnabled,
        organizationVersion: o.version,
        canManage: manager(m),
        provider: { configured: !!this.provider, model: this.provider?.model ?? null },
        plan: s.plan,
        limits: s.limits,
        usage: { monthRequests: s.monthRequests, monthTokens: s.monthTokens, memberTodayRequests: s.memberTodayRequests },
        budget: manager(m) && cap > 0 ? { capUsd: cap, spentUsd: s.spentUsd } : null,
        features,
      };
    });
  }
  async updateSettings(user: string, org: string, input: { enabled: boolean; version: number }) {
    await this.run(user, org, async (tx, m) => {
      if (!manager(m)) throw new ForbiddenException("Настройки ИИ меняют владелец или администратор");
      const updated = await tx.organization.updateMany({
        where: { id: org, version: input.version, deletedAt: null },
        data: { aiEnabled: input.enabled, version: { increment: 1 } },
      });
      if (!updated.count) throw teamError(409, "Настройки организации изменились. Обновите страницу.", "VERSION_CONFLICT");
      await tx.auditLog.create({
        data: {
          organizationId: org,
          actorMemberId: m.id,
          action: "ai.settings.updated",
          resourceType: "Organization",
          resourceId: org,
          requestId: randomUUID(),
          metadata: { aiEnabled: input.enabled },
        },
      });
    });
    return this.status(user, org);
  }
  async usageReport(user: string, org: string) {
    return this.run(user, org, async (tx, m) => {
      if (!manager(m)) throw new ForbiddenException("Отчёт об использовании ИИ доступен владельцу и администраторам");
      const [report, s] = await Promise.all([this.usage.report(tx, org), this.usage.snapshot(tx, org, m)]);
      return { ...report, plan: s.plan, limits: s.limits, monthRequests: s.monthRequests, monthTokens: s.monthTokens, spentUsd: s.spentUsd, budgetUsd: this.usage.budgetCap() };
    });
  }
  /** Pickers for the AI screen: only what the member can see (and act on). */
  async options(user: string, org: string) {
    return this.run(user, org, async (tx, m) => {
      const [tasks, projects, workspaces] = await Promise.all([
        tx.task.findMany({
          where: this.actionableTasks(org, m),
          select: { id: true, title: true, priority: true, dueAt: true, project: { select: { name: true } } },
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          take: 50,
        }),
        tx.project.findMany({
          where: { ...projectScope(org, m), archivedAt: null },
          select: { id: true, name: true, projectMemberRows: { where: { memberId: m.id }, select: { role: true }, take: 1 } },
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          take: 50,
        }),
        tx.workspace.findMany({
          where: {
            organizationId: org,
            deletedAt: null,
            archivedAt: null,
            OR: [{ visibility: "ORGANIZATION" }, { workspaceMemberRows: { some: { memberId: m.id } } }],
          },
          select: { id: true, name: true },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          take: 50,
        }),
      ]);
      return {
        role: m.role,
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, priority: t.priority, dueAt: t.dueAt, projectName: t.project?.name ?? null })),
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          canWrite: m.role !== "GUEST" && !!p.projectMemberRows[0] && p.projectMemberRows[0].role !== "VIEWER",
        })),
        workspaces,
      };
    });
  }
  async list(user: string, org: string, q: { status?: "PENDING" | "APPLIED" | "DISMISSED"; limit: number }) {
    return this.run(user, org, async (tx, m) => {
      const rows = await tx.aiSuggestion.findMany({
        where: { organizationId: org, actorMemberId: m.id, ...(q.status ? { status: q.status } : {}) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: q.limit,
      });
      return { data: rows.map((r) => this.dto(r)) };
    });
  }
  async detail(user: string, org: string, id: string) {
    return this.run(user, org, async (tx, m) => {
      const row = await tx.aiSuggestion.findFirst({ where: { id, organizationId: org, actorMemberId: m.id } });
      if (!row) throw new NotFoundException("Предложение не найдено");
      return this.dto(row);
    });
  }
  async dismiss(user: string, org: string, id: string) {
    return this.run(user, org, async (tx, m) => {
      const done = await tx.aiSuggestion.updateMany({
        where: { id, organizationId: org, actorMemberId: m.id, status: "PENDING" },
        data: { status: "DISMISSED", dismissedAt: new Date(), version: { increment: 1 } },
      });
      if (!done.count) {
        const exists = await tx.aiSuggestion.findFirst({ where: { id, organizationId: org, actorMemberId: m.id }, select: { id: true } });
        if (!exists) throw new NotFoundException("Предложение не найдено");
        throw teamError(409, "Предложение уже закрыто", "AI_SUGGESTION_CLOSED");
      }
      return this.dto((await tx.aiSuggestion.findFirst({ where: { id, organizationId: org } }))!);
    });
  }

  // ------------------------------------------------------------------ MODEL: task breakdown
  async breakdown(user: string, org: string, input: { taskId: string; guidance?: string }) {
    this.requireProvider();
    const ctx = await this.run(user, org, async (tx, m) => {
      await this.enabled(tx, org);
      this.actor(m);
      const task = await this.tasks.find(tx, org, input.taskId, m);
      if (task.projectId) await this.writableProject(tx, org, m, task.projectId);
      const subtasks = await tx.subtask.findMany({
        where: { organizationId: org, taskId: task.id, deletedAt: null },
        select: { title: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 30,
      });
      const data = {
        task: { title: task.title, description: (task.description ?? "").slice(0, 1500) },
        existingSubtasks: subtasks.map((s) => s.title.slice(0, 150)),
        guidance: input.guidance ?? null,
      };
      const usageId = await this.reserveModel(tx, org, m, "TASK_BREAKDOWN", data);
      return { task: { id: task.id, version: task.version, title: task.title, description: task.description }, subtasks, data, usageId };
    });
    const signals = detectInjectionSignals(ctx.task.title, ctx.task.description, input.guidance, ...ctx.subtasks.map((s) => s.title));
    const data = ctx.data;
    const { value, model } = await this.callModel(user, org, "TASK_BREAKDOWN", ctx.usageId, data, aiBreakdownOutputSchema, signals);
    const seen = new Set(ctx.subtasks.map((s) => s.title.trim().toLowerCase()));
    const actions: AiAction[] = [];
    for (const s of value.subtasks) {
      const title = normalizeAiText(s.title, 200);
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      actions.push({
        id: randomUUID(),
        type: "CREATE_SUBTASK",
        taskId: ctx.task.id,
        taskVersion: ctx.task.version,
        title,
        estimateMinutes: s.estimateMinutes ?? null,
      });
    }
    const minutes = actions.reduce((n, a) => n + (a.type === "CREATE_SUBTASK" ? (a.estimateMinutes ?? 0) : 0), 0);
    return this.persist(
      user,
      org,
      {
        feature: "TASK_BREAKDOWN",
        source: "MODEL",
        model,
        summary: `Подзадачи для «${normalizeAiText(ctx.task.title, 120)}»: ${actions.length}` + (minutes ? ` · оценка ≈ ${Math.round(minutes / 6) / 10} ч` : ""),
        notes: [...(value.note ? [normalizeAiText(value.note, 300)] : []), ...(actions.length ? [] : ["Новых подзадач не предложено."])],
        actions,
        injectionSignals: signals,
      },
      ctx.usageId,
    );
  }

  // ------------------------------------------------------------------ MODEL (+rules fallback): NL task creation
  async parse(user: string, org: string, input: { text: string; timeZone: string; projectId?: string }) {
    const now = new Date().toISOString();
    const signals = detectInjectionSignals(input.text);
    const ctx = await this.run(user, org, async (tx, m) => {
      await this.enabled(tx, org);
      this.actor(m);
      if (input.projectId) await this.writableProject(tx, org, m, input.projectId);
      if (!this.provider) return { usageId: null as string | null, quota: null as string | null };
      try {
        const usageId = await this.reserveModel(tx, org, m, "NATURAL_LANGUAGE_INPUT", { text: input.text, now, timeZone: input.timeZone });
        return { usageId: usageId as string | null, quota: null };
      } catch (e) {
        // Quota/budget exhausted → graceful degradation to the deterministic parser, not an error.
        if (e instanceof HttpException && e.getStatus() === 429)
          return { usageId: null, quota: (e.getResponse() as { reason?: string }).reason ?? "AI_QUOTA_EXCEEDED" };
        throw e;
      }
    });
    const notes: string[] = [];
    let draftActions: AiAction[] | null = null;
    let model: string | null = null;
    if (ctx.usageId) {
      try {
        const out = await this.callModel(
          user,
          org,
          "NATURAL_LANGUAGE_INPUT",
          ctx.usageId,
          { text: input.text, now, timeZone: input.timeZone },
          aiParseOutputSchema,
          signals,
        );
        model = out.model;
        const lo = Date.parse(now) - 86_400_000,
          hi = Date.parse(now) + 3 * 365 * 86_400_000;
        draftActions = out.value.tasks.map((t) => {
          let dueAt = t.dueAt ? new Date(t.dueAt).toISOString() : null;
          if (dueAt && (Date.parse(dueAt) < lo || Date.parse(dueAt) > hi)) {
            notes.push("Модель предложила нереалистичный срок — он не перенесён, укажите дату вручную.");
            dueAt = null;
          }
          return {
            id: randomUUID(),
            type: "CREATE_TASK" as const,
            title: normalizeAiText(t.title, 300) || "Новая задача",
            description: t.description ? normalizeAiText(t.description, 2000, true) || null : null,
            priority: (t.priority ?? "NONE") as Priority,
            dueAt,
            projectId: input.projectId ?? null,
          };
        });
      } catch (e) {
        if (!(e instanceof HttpException) || ![502, 503, 504].includes(e.getStatus())) throw e;
        notes.push("Модель сейчас недоступна — задача разобрана по правилам. Проверьте дату и название.");
      }
    } else if (ctx.quota) notes.push("Лимит ИИ исчерпан — задача разобрана по правилам. Проверьте дату и название.");
    else notes.push("Модель не подключена — задача разобрана по правилам (даты, время, срочность).");
    if (!draftActions) {
      const r = parseTaskText(input.text, now, input.timeZone);
      if (r.recognized.length) notes.push("Распознано: " + r.recognized.join(", "));
      draftActions = [
        { id: randomUUID(), type: "CREATE_TASK", title: r.title, description: null, priority: r.priority, dueAt: r.dueAt, projectId: input.projectId ?? null },
      ];
    }
    const draft: Draft = {
      feature: "NATURAL_LANGUAGE_INPUT",
      source: model ? "MODEL" : "RULES",
      model,
      summary: draftActions.length === 1 ? "Задача из текста готова к проверке" : `Задачи из текста: ${draftActions.length}`,
      notes,
      actions: draftActions,
      injectionSignals: signals,
    };
    if (model) return this.persist(user, org, draft, ctx.usageId);
    return this.rules(user, org, "NATURAL_LANGUAGE_INPUT", async () => draft);
  }

  // ------------------------------------------------------------------ RULES: priority suggestions
  async priorities(user: string, org: string, input: { projectId?: string }) {
    return this.rules(user, org, "PRIORITY_ASSISTANT", async (tx, m) => {
      if (input.projectId) await this.writableProject(tx, org, m, input.projectId);
      const rows = await tx.task.findMany({
        where: this.actionableTasks(org, m, input.projectId),
        select: { id: true, title: true, status: true, priority: true, dueAt: true, createdAt: true, version: true },
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
        take: 200,
      });
      const blocking = await this.blocking(tx, org, rows.map((r) => r.id));
      const now = new Date().toISOString();
      const scored = rows
        .map((r) => ({
          r,
          s: suggestPriority(
            { status: r.status, priority: r.priority, dueAt: r.dueAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), blockingCount: blocking.get(r.id) ?? 0 },
            now,
          ),
        }))
        .filter((x): x is { r: (typeof rows)[number]; s: NonNullable<typeof x.s> } => !!x.s)
        .sort((a, b) => b.s.score - a.s.score)
        .slice(0, 20);
      return {
        feature: "PRIORITY_ASSISTANT",
        source: "RULES",
        model: null,
        summary: scored.length
          ? `Предлагаем повысить приоритет у задач: ${scored.length} (из ${rows.length} открытых)`
          : rows.length
            ? `Приоритеты ${rows.length} открытых задач согласованы со сроками — изменений нет`
            : "Открытых задач для анализа нет",
        notes: [
          "Правила: просрочка и близкий дедлайн, блокировка других задач, долгое ожидание. Понижать приоритет помощник не предлагает.",
          ...(rows.length === 200 ? ["Учтены первые 200 задач по ближайшему сроку."] : []),
        ],
        actions: scored.map(({ r, s }) => ({
          id: randomUUID(),
          type: "UPDATE_PRIORITY" as const,
          taskId: r.id,
          taskVersion: r.version,
          taskTitle: r.title,
          from: r.priority,
          to: s.to,
          reasons: s.reasons,
        })),
        injectionSignals: 0,
      };
    });
  }
  private async blocking(tx: Tx, org: string, ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const rows = await tx.taskDependency.groupBy({
      by: ["dependsOnTaskId"],
      where: { organizationId: org, dependsOnTaskId: { in: ids }, task: { deletedAt: null, status: open } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.dependsOnTaskId, r._count._all]));
  }

  // ------------------------------------------------------------------ RULES: daily plan & smart scheduling
  async plan(
    user: string,
    org: string,
    feature: "DAILY_PLANNING" | "SMART_SCHEDULING",
    input: { date: string; days?: number; timeZone: string; workspaceId: string; workday: { start: string; end: string }; projectId?: string },
  ) {
    return this.rules(user, org, feature, async (tx, m) => {
      const ws = await tx.workspace.findFirst({
        where: {
          id: input.workspaceId,
          organizationId: org,
          deletedAt: null,
          OR: [{ visibility: "ORGANIZATION" }, { workspaceMemberRows: { some: { memberId: m.id } } }],
        },
        select: { id: true, archivedAt: true },
      });
      if (!ws) throw new NotFoundException("Пространство недоступно");
      if (ws.archivedAt) throw teamError(409, "Пространство в архиве", "WORKSPACE_ARCHIVED");
      if (input.projectId) await this.writableProject(tx, org, m, input.projectId);
      const days = feature === "DAILY_PLANNING" ? 1 : (input.days ?? 3);
      const windows: Interval[] = [];
      for (let i = 0; i < days; i++) windows.push(workdayWindow(addLocalDays(input.date, i), input.timeZone, input.workday));
      const nowMs = Date.now();
      const horizonEnd = windows.at(-1)!.end;
      if (horizonEnd <= nowMs) throw teamError(400, "Выберите сегодняшнюю или будущую дату", "PAST_DATE");
      const range = calendarRangeSchema.parse({ from: iso(windows[0]!.start), to: iso(horizonEnd), timeZone: input.timeZone, limit: 200 });
      const items = await this.calendar.list(tx, org, m, range);
      const busy = items.data.filter((i) => i.source === "EVENT" && !i.allDay).map((i) => ({ start: Date.parse(i.startsAt), end: Date.parse(i.endsAt) }));
      const free = windows.flatMap((w) => freeIntervals(w, busy, nowMs));
      const where = this.actionableTasks(org, m, input.projectId);
      const rows = await tx.task.findMany({
        where:
          feature === "SMART_SCHEDULING"
            ? { ...where, dueAt: { not: null, lte: new Date(horizonEnd + 7 * 86_400_000) } }
            : where,
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueAt: true,
          createdAt: true,
          projectId: true,
          version: true,
          project: { select: { workspaceId: true } },
        },
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
        take: 200,
      });
      const blocking = await this.blocking(tx, org, rows.map((r) => r.id));
      const nowIso = iso(nowMs);
      const scored = rows.map((r) => ({
        r,
        score: priorityScore(
          { status: r.status, priority: r.priority, dueAt: r.dueAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), blockingCount: blocking.get(r.id) ?? 0 },
          nowIso,
        ),
      }));
      const overdue = rows.filter((r) => r.dueAt && r.dueAt.getTime() < nowMs);
      const candidates =
        feature === "DAILY_PLANNING"
          ? scored
          .filter(
            ({ r }) =>
              r.status === "IN_PROGRESS" ||
              r.priority === "HIGH" ||
              r.priority === "URGENT" ||
              (r.dueAt && r.dueAt.getTime() <= windows[0]!.end + 7 * 86_400_000),
          )
          .sort((a, b) => b.score - a.score)
          : [...scored].sort(
              (a, b) => (a.r.dueAt?.getTime() ?? Infinity) - (b.r.dueAt?.getTime() ?? Infinity) || b.score - a.score,
            );
      const placed = placeTasks(
        candidates.map(({ r }) => ({
          id: r.id,
          minutes: defaultEstimateMinutes[r.priority],
          // Overdue work is scheduled as early as possible instead of being dropped.
          dueAt: r.dueAt && r.dueAt.getTime() > nowMs ? r.dueAt.toISOString() : null,
        })),
        free,
        feature === "DAILY_PLANNING" ? 10 : 0,
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      const actions: AiAction[] = placed.blocks.map((b) => {
        const r = byId.get(b.taskId)!;
        return {
          id: randomUUID(),
          type: "SCHEDULE_BLOCK",
          taskId: r.id,
          taskVersion: r.version,
          title: normalizeAiText("Фокус: " + r.title, 300),
          startsAt: iso(b.start),
          endsAt: iso(b.end),
          timeZone: input.timeZone,
          workspaceId: r.project?.workspaceId ?? ws.id,
          projectId: r.projectId,
        };
      });
      const minutes = placed.blocks.reduce((n, b) => n + (b.end - b.start) / 60_000, 0);
      const freeMinutes = free.reduce((n, f) => n + (f.end - f.start) / 60_000, 0);
      const unplaced = placed.unplaced.map((id) => byId.get(id)!.title).slice(0, 8);
      const notes = [
        `Свободно в рабочие часы: ${Math.round(freeMinutes / 6) / 10} ч; занятость взята из видимых вам событий календаря.`,
        "Оценка длительности по приоритету: срочно 90 мин, высокий 60, средний 45, остальные 30.",
        ...(overdue.length ? [`Просроченных задач: ${overdue.length} — они поставлены как можно раньше.`] : []),
        ...(unplaced.length ? ["Не поместилось: " + unplaced.join("; ")] : []),
        ...(items.pageInfo.hasMore ? ["В календаре больше 200 записей за период — учтены первые 200."] : []),
      ];
      return {
        feature,
        source: "RULES",
        model: null,
        summary: actions.length
          ? `${feature === "DAILY_PLANNING" ? "План на " + input.date : `Расписание на ${days} дн. с ${input.date}`}: ${actions.length} блок(ов), ${Math.round(minutes / 6) / 10} ч`
          : candidates.length
            ? "Свободного времени не хватает — ни одна задача не поместилась целиком"
            : "Подходящих открытых задач нет — планировать нечего",
        notes,
        actions,
        injectionSignals: 0,
      };
    });
  }

  // ------------------------------------------------------------------ MODEL: project assistant (read-only answer)
  async assistant(user: string, org: string, input: { projectId: string; question: string }) {
    this.requireProvider();
    const ctx = await this.run(user, org, async (tx, m) => {
      await this.enabled(tx, org);
      const p = await accessProject(tx, org, m, input.projectId);
      const tasks = await tx.task.findMany({
        where: { organizationId: org, projectId: p.id, deletedAt: null },
        select: { id: true, title: true, status: true, priority: true, dueAt: true },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: 60,
      });
      const counts = await tx.task.groupBy({
        by: ["status"],
        where: { organizationId: org, projectId: p.id, deletedAt: null },
        _count: { _all: true },
      });
      // Short opaque refs instead of raw ids keep prompts small and make foreign ids unforgeable.
      const refs = tasks.map((t, i) => ({ ref: "T" + (i + 1), t }));
      const data = {
        now: new Date().toISOString(),
        project: { name: p.name, description: (p.description ?? "").slice(0, 1000), dueAt: p.dueAt?.toISOString() ?? null },
        statusCounts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
        tasks: refs.map(({ ref, t }) => ({ id: ref, title: t.title.slice(0, 150), status: t.status, priority: t.priority, dueAt: t.dueAt?.toISOString() ?? null })),
        tasksTruncated: tasks.length === 60,
        question: input.question,
      };
      const usageId = await this.reserveModel(tx, org, m, "PROJECT_ASSISTANT", data);
      const canWrite = m.role !== "GUEST" && p.role !== "VIEWER" && !p.archivedAt;
      return { p: { id: p.id, name: p.name, description: p.description, dueAt: p.dueAt }, tasks, refs, data, usageId, canWrite };
    });
    const signals = detectInjectionSignals(input.question, ctx.p.name, ctx.p.description, ...ctx.tasks.map((t) => t.title));
    const { refs, data } = ctx;
    const { value, model } = await this.callModel(user, org, "PROJECT_ASSISTANT", ctx.usageId, data, aiAssistantOutputSchema, signals);
    const byRef = new Map(refs.map(({ ref, t }) => [ref, t]));
    const references = [...new Set(value.referencedTaskIds)]
      .map((r) => byRef.get(r))
      .filter((t): t is NonNullable<typeof t> => !!t)
      .map((t) => ({ taskId: t.id, title: t.title }));
    const dropped = value.referencedTaskIds.length - references.length;
    const actions: AiAction[] = ctx.canWrite
      ? value.suggestedTasks.map((s) => ({
          id: randomUUID(),
          type: "CREATE_TASK",
          title: normalizeAiText(s.title, 300) || "Новая задача",
          description: null,
          priority: (s.priority ?? "NONE") as Priority,
          dueAt: null,
          projectId: ctx.p.id,
        }))
      : [];
    const notes = [
      "Ответ основан только на данных проекта, доступных вам. Проверьте важные выводы.",
      ...(dropped > 0 ? ["Ссылки модели на неизвестные задачи отброшены."] : []),
      ...(!ctx.canWrite && value.suggestedTasks.length ? ["Создавать задачи в этом проекте могут участники с правом записи."] : []),
    ];
    return this.persist(
      user,
      org,
      {
        feature: "PROJECT_ASSISTANT",
        source: "MODEL",
        model,
        summary: "Вопрос: " + normalizeAiText(input.question, 200),
        notes,
        actions,
        injectionSignals: signals,
        answer: { text: normalizeAiText(value.answer, 2000, true), references },
      },
      ctx.usageId,
    );
  }

  // ------------------------------------------------------------------ RULES metrics + optional MODEL summary
  private async metrics(tx: Tx, org: string, m: M, days: number, timeZone: string): Promise<AiInsights> {
    const now = new Date();
    const from = new Date(now.getTime() - (days + 1) * 86_400_000);
    const rows = await tx.task.findMany({
      where: {
        organizationId: org,
        deletedAt: null,
        OR: [{ createdById: m.id }, { assigneeId: m.id }],
        AND: [
          { OR: [{ projectId: null }, { project: projectScope(org, m) }] },
          { OR: [{ createdAt: { gte: from } }, { completedAt: { gte: from } }, { status: open }] },
        ],
      },
      select: { createdAt: true, completedAt: true, dueAt: true, status: true },
      take: 5001,
    });
    return computeInsights(
      rows.slice(0, 5000).map((r) => ({
        createdAt: r.createdAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null,
        dueAt: r.dueAt?.toISOString() ?? null,
        status: r.status,
      })),
      now.toISOString(),
      days,
      timeZone,
      rows.length > 5000,
    );
  }
  async insights(user: string, org: string, q: { days: number; timeZone: string }) {
    return this.run(user, org, (tx, m) => this.metrics(tx, org, m, q.days, q.timeZone));
  }
  async insightsSummary(user: string, org: string, q: { days: number; timeZone: string }) {
    this.requireProvider();
    const ctx = await this.run(user, org, async (tx, m) => {
      await this.enabled(tx, org);
      const metrics = await this.metrics(tx, org, m, q.days, q.timeZone);
      // Only aggregate numbers leave the system for this feature (no titles or descriptions).
      const { observations: _o, ...numbers } = metrics;
      void _o;
      const usageId = await this.reserveModel(tx, org, m, "PRODUCTIVITY_INSIGHTS", numbers);
      return { metrics, numbers, usageId };
    });
    const { numbers } = ctx;
    const { value, model } = await this.callModel(user, org, "PRODUCTIVITY_INSIGHTS", ctx.usageId, numbers, aiInsightsOutputSchema, 0);
    const suggestion = await this.persist(
      user,
      org,
      {
        feature: "PRODUCTIVITY_INSIGHTS",
        source: "MODEL",
        model,
        summary: normalizeAiText(value.summary, 800),
        notes: value.tips.map((t) => normalizeAiText(t, 200)),
        actions: [],
        injectionSignals: 0,
      },
      ctx.usageId,
    );
    return { insights: ctx.metrics, suggestion };
  }
  static modelFeature(f: AiFeature) {
    return aiModelFeatures.includes(f);
  }
}
