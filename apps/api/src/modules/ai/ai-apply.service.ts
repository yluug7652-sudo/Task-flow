import { ConflictException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  aiActionSchema,
  calendarEventCreateSchema,
  normalizeAiText,
  taskEngineCreateSchema,
  type AiAction,
} from "@taskflow/shared";
import { TenantDatabaseService, type AuthorizedMembership } from "../../database/tenant-database.service";
import { accessProject } from "../projects/project-access";
import { ProjectsService } from "../projects/projects.service";
import { TasksService } from "../tasks/tasks.service";
import { CalendarService } from "../calendar/calendar.service";
import { teamError } from "../organizations/team-http";

type Tx = Prisma.TransactionClient;
type M = AuthorizedMembership;
/**
 * PHASE9 explicit confirmation. Only the suggestion's own author can apply it, only while PENDING
 * and not expired, only the actions they selected. Every action goes through the EXISTING domain
 * services (same authorization, optimistic versions, audit, outbox, notifications) inside ONE
 * transaction: all selected actions succeed or nothing changes. AI has no delete action type.
 */
@Injectable()
export class AiApplyService {
  constructor(
    private readonly tenant: TenantDatabaseService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly calendar: CalendarService,
  ) {}
  async apply(user: string, org: string, id: string, input: { actions: { id: string; title?: string }[] }) {
    return this.tenant.withOrganization({ userId: user, organizationId: org }, async (tx, m) => {
      // Row lock serializes concurrent applies of the same suggestion (double click, two tabs).
      await tx.$queryRaw`SELECT id FROM "AiSuggestion" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
      const row = await tx.aiSuggestion.findFirst({ where: { id, organizationId: org, actorMemberId: m.id } });
      if (!row) throw new NotFoundException("Предложение не найдено");
      if (row.status !== "PENDING") throw teamError(409, "Предложение уже применено или отклонено", "AI_SUGGESTION_CLOSED");
      if (row.expiresAt.getTime() < Date.now())
        throw teamError(409, "Срок предложения истёк. Сформируйте новое на свежих данных.", "AI_SUGGESTION_EXPIRED");
      const org_ = await tx.organization.findFirst({ where: { id: org }, select: { aiEnabled: true } });
      if (!org_?.aiEnabled) throw teamError(403, "ИИ-функции отключены администратором организации", "AI_DISABLED");
      const stored = z.array(aiActionSchema).parse(row.actions);
      const byId = new Map(stored.map((a) => [a.id, a]));
      const selected = input.actions.map((s) => {
        const a = byId.get(s.id);
        if (!a) throw teamError(400, "Действие не входит в это предложение", "UNKNOWN_ACTION");
        if (s.title && a.type === "UPDATE_PRIORITY") throw teamError(400, "Название меняется только у создаваемых объектов", "TITLE_NOT_EDITABLE");
        return s.title ? ({ ...a, title: normalizeAiText(s.title, 300) } as AiAction) : a;
      });
      const versions = new Map<string, number>();
      const results: { actionId: string; type: AiAction["type"]; resourceType: string; resourceId: string }[] = [];
      try {
        for (const a of selected) results.push(await this.one(tx, org, m, a, versions));
      } catch (e) {
        // Any failure rolls back the WHOLE transaction: no action of this suggestion is applied.
        if (e instanceof ConflictException)
          throw teamError(409, "Данные изменились после формирования предложения. Сформируйте его заново.", "AI_STALE");
        throw e;
      }
      const now = new Date();
      await tx.aiSuggestion.update({
        where: { id: row.id },
        data: { status: "APPLIED", appliedAt: now, appliedActionIds: selected.map((a) => a.id), version: { increment: 1 } },
      });
      const counts: Record<string, number> = {};
      for (const a of selected) counts[a.type] = (counts[a.type] ?? 0) + 1;
      await tx.auditLog.create({
        data: {
          organizationId: org,
          actorMemberId: m.id,
          action: "ai.suggestion.applied",
          resourceType: "AiSuggestion",
          resourceId: row.id,
          requestId: randomUUID(),
          // Content-free: feature, source and action counts only.
          metadata: { feature: row.feature, source: row.source, actions: counts, selected: selected.length, offered: stored.length },
        },
      });
      return { suggestionId: row.id, status: "APPLIED" as const, appliedAt: now.toISOString(), results };
    });
  }
  /**
   * SCHEDULE_BLOCK source check (PHASE9 audit fix 3). The task row is locked FOR SHARE until commit,
   * so it cannot change between this check and the event insert (a concurrent edit waits for us and
   * then bumps the version as usual). Re-runs the normal task access check (workspace/project
   * visibility). Deleted, inaccessible, completed/canceled, moved or edited → 409 AI_STALE.
   */
  private async assertScheduleSourceFresh(tx: Tx, org: string, m: M, a: Extract<AiAction, { type: "SCHEDULE_BLOCK" }>) {
    const stale = (message: string) => teamError(409, message, "AI_STALE");
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Task" WHERE id=${a.taskId}::uuid AND "organizationId"=${org}::uuid AND "deletedAt" IS NULL FOR SHARE`;
    if (!locked.length) throw stale("Задача из плана удалена или больше недоступна. Сформируйте план заново.");
    let task;
    try {
      task = await this.tasks.find(tx, org, a.taskId!, m);
    } catch (e) {
      if (e instanceof HttpException && (e.getStatus() === 404 || e.getStatus() === 403))
        throw stale("Задача из плана удалена или больше недоступна. Сформируйте план заново.");
      throw e;
    }
    if (task.status === "DONE" || task.status === "CANCELED")
      throw stale("Задача из плана уже завершена или отменена — блок времени для неё не создан. Сформируйте план заново.");
    if (a.taskVersion === null || task.version !== a.taskVersion || (task.projectId ?? null) !== a.projectId)
      throw stale("Задача из плана изменилась после формирования предложения. Сформируйте план заново.");
  }
  private async one(tx: Tx, org: string, m: M, a: AiAction, versions: Map<string, number>) {
    const base = { actionId: a.id, type: a.type };
    if (a.type === "CREATE_TASK") {
      if (a.projectId) {
        const p = await accessProject(tx, org, m, a.projectId);
        const out = (await this.projects.dispatch(tx, org, m, "POST", ["projects", a.projectId, "tasks"], {
          version: p.version,
          title: a.title,
          description: a.description,
          priority: a.priority,
          dueAt: a.dueAt,
        }, {})) as { task: { id: string } };
        return { ...base, resourceType: "Task", resourceId: out.task.id };
      }
      const input = taskEngineCreateSchema.parse({ title: a.title, description: a.description, priority: a.priority, dueAt: a.dueAt });
      const t = await this.tasks.create(tx, org, m, input);
      return { ...base, resourceType: "Task", resourceId: t.id };
    }
    if (a.type === "CREATE_SUBTASK") {
      let version = versions.get(a.taskId);
      if (version === undefined) {
        const t = await this.tasks.find(tx, org, a.taskId, m);
        if (t.version !== a.taskVersion) throw new ConflictException();
        version = t.version;
      }
      const out = (await this.tasks.mutate(tx, org, m, a.taskId, version, "subtasks.create", { title: a.title })) as { version: number };
      versions.set(a.taskId, out.version);
      return { ...base, resourceType: "Task", resourceId: a.taskId };
    }
    if (a.type === "UPDATE_PRIORITY") {
      const version = versions.get(a.taskId) ?? a.taskVersion;
      const out = (await this.tasks.mutate(tx, org, m, a.taskId, version, "update", { priority: a.to, version })) as { version: number };
      versions.set(a.taskId, out.version);
      return { ...base, resourceType: "Task", resourceId: a.taskId };
    }
    if (a.taskId) await this.assertScheduleSourceFresh(tx, org, m, a);
    const event = calendarEventCreateSchema.parse({
      workspaceId: a.workspaceId,
      projectId: a.projectId,
      title: a.title,
      description: "Блок времени, предложенный ИИ-планировщиком TASKFLOW и подтверждённый вами.",
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      timeZone: a.timeZone,
    });
    try {
      const out = await this.calendar.create(tx, org, m, event);
      return { ...base, resourceType: "CalendarEvent", resourceId: out.id };
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === 404) throw new NotFoundException("Пространство или проект больше недоступны");
      throw e;
    }
  }
}
