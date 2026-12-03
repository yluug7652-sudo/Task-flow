import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { Prisma, Task } from "@prisma/client";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import type {
  TaskEngineQuery,
  TaskEngineCreate,
  TaskEngineUpdate,
} from "@taskflow/shared";
import {
  TenantDatabaseService,
  AuthorizedMembership,
} from "../../database/tenant-database.service";
import { requireTaskWriter, requireTaskOwner } from "./task-policy";
import { accessProject } from "../projects/project-access";
import { notifyTaskPeople } from "../notifications/task-notify";
type Tx = Prisma.TransactionClient;
export const taskInclude = {
  taskTagRows: {
    where: { tag: { deletedAt: null } },
    take: 20,
    orderBy: { createdAt: "asc" as const },
    select: { tag: { select: { id: true, name: true } } },
  },
  _count: {
    select: {
      subtaskRows: { where: { deletedAt: null } },
      taskCommentRows: { where: { deletedAt: null } },
    },
  },
};
const include = taskInclude;
const cursorSchema = z.strictObject({
  id: z.uuid(),
  value: z.iso.datetime().nullable(),
  fingerprint: z.string().length(64),
});
export function taskCursorFingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function cursorDecode(value: string | undefined, fingerprint: string) {
  if (!value) return null;
  try {
    const c = cursorSchema.parse(
      JSON.parse(Buffer.from(value, "base64url").toString()),
    );
    if (c.fingerprint !== fingerprint) throw new Error();
    return c;
  } catch {
    throw new BadRequestException("Недействительный курсор страницы");
  }
}
function page<T extends { id: string; createdAt: Date; dueAt?: Date | null }>(
  rows: T[],
  limit: number,
  fp: string,
  due = false,
) {
  const hasMore = rows.length > limit,
    data = rows.slice(0, limit),
    last = data.at(-1);
  return {
    data,
    pageInfo: {
      hasMore,
      nextCursor:
        hasMore && last
          ? Buffer.from(
              JSON.stringify({
                id: last.id,
                value: due
                  ? (last.dueAt?.toISOString() ?? null)
                  : last.createdAt.toISOString(),
                fingerprint: fp,
              }),
            ).toString("base64url")
          : null,
    },
  };
}
function after(
  c: NonNullable<ReturnType<typeof cursorDecode>>,
  field: "createdAt" | "dueAt",
  asc: boolean,
): Prisma.TaskWhereInput {
  const op = asc ? "gt" : "lt";
  if (c.value === null) return { dueAt: null, id: { gt: c.id } };
  const d = new Date(c.value);
  return {
    OR: [
      { [field]: { [op]: d } },
      { [field]: d, id: { [op]: c.id } },
      ...(field === "dueAt" ? [{ dueAt: null }] : []),
    ],
  };
}
export function taskDto(
  row: Task & {
    taskTagRows: { tag: { id: string; name: string } }[];
    _count: { subtaskRows: number; taskCommentRows: number };
  },
) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    projectId: row.projectId,
    createdById: row.createdById,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueAt: row.dueAt,
    completedAt: row.completedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    tags: row.taskTagRows.map((x) => x.tag),
    counts: {
      subtasks: row._count.subtaskRows,
      comments: row._count.taskCommentRows,
    },
  };
}
const dto = taskDto;
@Injectable()
export class TasksService {
  constructor(private readonly tenant: TenantDatabaseService) {}
  run<T>(
    userId: string,
    organizationId: string,
    work: (tx: Tx, m: AuthorizedMembership) => Promise<T>,
  ) {
    return this.tenant.withOrganization({ userId, organizationId }, work);
  }
  async audit(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    action: string,
    id: string,
    version: number,
  ) {
    await tx.auditLog.create({
      data: {
        organizationId: org,
        actorMemberId: m.id,
        action,
        resourceType: "Task",
        resourceId: id,
        requestId: randomUUID(),
        metadata: { version },
      },
    });
    await tx.outboxEvent.create({
      data: {
        organizationId: org,
        eventType: action,
        resourceId: id,
        resourceVersion: version,
      },
    });
  }
  async find(
    tx: Tx,
    org: string,
    id: string,
    membership?: AuthorizedMembership,
  ) {
    const row = await tx.task.findFirst({
      where: { id, organizationId: org, deletedAt: null },
      include,
    });
    if (!row) throw new NotFoundException("Задача не найдена");
    if (row.projectId) {
      if (!membership) throw new NotFoundException("Задача не найдена");
      await accessProject(tx, org, membership, row.projectId);
    }
    return row;
  }
  async list(tx: Tx, org: string, q: TaskEngineQuery) {
    const { cursor, limit, ...filters } = q;
    const fp = taskCursorFingerprint({ org, ...filters });
    const c = cursorDecode(cursor, fp),
      due = q.sort === "due-asc",
      asc = q.sort !== "created-desc";
    if (c && !due && c.value === null)
      throw new BadRequestException("Недействительный курсор");
    const text = q.q?.replace(/[\\%_]/g, "\\$&");
    const where: Prisma.TaskWhereInput = {
      organizationId: org,
      projectId: null,
      deletedAt: null,
      ...(q.status ? { status: q.status } : {}),
      ...(q.priority ? { priority: q.priority } : {}),
      ...(q.tag
        ? {
            taskTagRows: {
              some: {
                tag: {
                  projectId: null,
                  deletedAt: null,
                  name: { equals: q.tag, mode: "insensitive" },
                },
              },
            },
          }
        : {}),
      ...(q.due
        ? {
            dueAt: { [q.due === "overdue" ? "lt" : "gte"]: new Date() },
            status: { notIn: ["DONE", "CANCELED"] },
          }
        : {}),
      AND: [
        ...(text
          ? [
              {
                OR: [
                  { title: { contains: text, mode: "insensitive" as const } },
                  {
                    description: {
                      contains: text,
                      mode: "insensitive" as const,
                    },
                  },
                ],
              },
            ]
          : []),
        ...(c ? [after(c, due ? "dueAt" : "createdAt", asc)] : []),
        ...(q.status ? [{ status: q.status }] : []),
      ],
    };
    const rows = await tx.task.findMany({
      where,
      take: limit + 1,
      include,
      orderBy: due
        ? [{ dueAt: { sort: "asc", nulls: "last" } }, { id: "asc" }]
        : [{ createdAt: asc ? "asc" : "desc" }, { id: asc ? "asc" : "desc" }],
    });
    const result = page(rows, limit, fp, due);
    return { ...result, data: result.data.map(dto) };
  }
  async create(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    input: TaskEngineCreate,
  ) {
    requireTaskWriter(m);
    const row = await tx.task.create({
      data: {
        ...input,
        organizationId: org,
        createdById: m.id,
        completedAt: input.status === "DONE" ? new Date() : null,
      },
      include,
    });
    await this.audit(tx, org, m, "task.created", row.id, row.version);
    return dto(row);
  }
  async detail(tx: Tx, org: string, id: string, m?: AuthorizedMembership) {
    return dto(await this.find(tx, org, id, m));
  }
  async children(
    tx: Tx,
    org: string,
    id: string,
    kind: "subtasks" | "comments",
    q: { limit: number; cursor?: string },
    m?: AuthorizedMembership,
  ) {
    await this.find(tx, org, id, m);
    const fp = taskCursorFingerprint({ org, id, kind }),
      c = cursorDecode(q.cursor, fp);
    if (c?.value === null)
      throw new BadRequestException("Недействительный курсор");
    const where = {
      organizationId: org,
      taskId: id,
      deletedAt: null,
      ...(c
        ? {
            OR: [
              { createdAt: { gt: new Date(c.value!) } },
              { createdAt: new Date(c.value!), id: { gt: c.id } },
            ],
          }
        : {}),
    };
    const orderBy = [{ createdAt: "asc" as const }, { id: "asc" as const }];
    if (kind === "subtasks")
      return page(
        await tx.subtask.findMany({
          where,
          take: q.limit + 1,
          orderBy,
          select: { id: true, title: true, status: true, createdAt: true },
        }),
        q.limit,
        fp,
      );
    return page(
      await tx.taskComment.findMany({
        where,
        take: q.limit + 1,
        orderBy,
        select: {
          id: true,
          body: true,
          authorId: true,
          createdAt: true,
          editedAt: true,
          author: { select: { user: { select: { displayName: true } } } },
        },
      }),
      q.limit,
      fp,
    );
  }
  async mutate(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    id: string,
    version: number,
    op: string,
    data: Record<string, unknown>,
    childId?: string,
  ) {
    requireTaskWriter(m);
    // Project lock FIRST; a concurrent standalone attach is detected after taking the task lock.
    const initial = await this.find(tx, org, id, m);
    if (initial.projectId)
      await accessProject(tx, org, m, initial.projectId, true);
    await tx.$queryRaw`SELECT id FROM "Task" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid AND "deletedAt" IS NULL FOR UPDATE`;
    const row = await this.find(tx, org, id, m);
    if (initial.projectId !== row.projectId)
      throw new ConflictException("Задача перемещена. Обновите данные.");
    if (row.version !== version)
      throw new ConflictException(
        "Задача изменилась. Обновите данные и повторите.",
      );
    let changes: Prisma.TaskUncheckedUpdateInput = {
      version: { increment: 1 },
    };
    const action = "task." + op;
    if (op === "update") {
      const input = data as TaskEngineUpdate;
      if (input.dueAt && row.recurrenceRuleId) {
        const recurrence = await tx.recurrenceRule.findFirst({
          where: { organizationId: org, id: row.recurrenceRuleId },
          select: { untilAt: true },
        });
        if (
          recurrence?.untilAt &&
          recurrence.untilAt.getTime() < Date.parse(input.dueAt)
        )
          throw new BadRequestException(
            "Окончание повторений не может быть раньше нового дедлайна серии",
          );
      }
      // A source deadline change invalidates occurrence anchors. Keep this under
      // the same project-first/source lock as calendar writes.
      if (
        input.dueAt !== undefined &&
        (input.dueAt === null
          ? row.dueAt !== null
          : Date.parse(input.dueAt) !== row.dueAt?.getTime())
      )
        await tx.calendarException.deleteMany({
          where: { organizationId: org, taskId: id },
        });
      const { version: _version, ...fields } = input;
      void _version;
      changes = {
        ...changes,
        ...fields,
        ...(fields.status
          ? { completedAt: fields.status === "DONE" ? new Date() : null }
          : {}),
      };
      if (row.projectId && fields.status) {
        const column = await tx.projectColumn.findFirst({
          where: {
            organizationId: org,
            projectId: row.projectId,
            status: fields.status,
          },
          orderBy: [{ position: "asc" }, { id: "asc" }],
        });
        if (!column)
          throw new BadRequestException("Нет колонки для этого статуса");
        changes.columnId = column.id;
      }
    } else if (op === "delete") {
      if (!row.projectId) requireTaskOwner(m, row.createdById);
      changes.deletedAt = new Date();
      await tx.taskDependency.deleteMany({
        where: {
          organizationId: org,
          OR: [{ taskId: id }, { dependsOnTaskId: id }],
        },
      });
    } else if (op === "subtasks.create") {
      await tx.subtask.create({
        data: { organizationId: org, taskId: id, title: String(data.title) },
      });
    } else if (op.startsWith("subtasks.")) {
      const child = await tx.subtask.findFirst({
        where: {
          id: childId,
          taskId: id,
          organizationId: org,
          deletedAt: null,
        },
      });
      if (!child) throw new NotFoundException("Подзадача не найдена");
      await tx.subtask.update({
        where: { id: child.id },
        data: op.endsWith("delete")
          ? { deletedAt: new Date(), version: { increment: 1 } }
          : {
              ...(typeof data.title === "string" ? { title: data.title } : {}),
              ...(data.status ? { status: data.status as Task["status"] } : {}),
              version: { increment: 1 },
            },
      });
    } else if (op === "comments.create") {
      await tx.taskComment.create({
        data: {
          organizationId: org,
          taskId: id,
          authorId: m.id,
          body: String(data.body),
        },
      });
    } else if (op.startsWith("comments.")) {
      const comment = await tx.taskComment.findFirst({
        where: {
          id: childId,
          taskId: id,
          organizationId: org,
          deletedAt: null,
        },
      });
      if (!comment) throw new NotFoundException("Комментарий не найден");
      requireTaskOwner(m, comment.authorId);
      await tx.taskComment.update({
        where: { id: comment.id },
        data: op.endsWith("delete")
          ? { deletedAt: new Date() }
          : { body: String(data.body), editedAt: new Date() },
      });
    } else if (op === "tags.create") {
      if (row.taskTagRows.length >= 20)
        throw new BadRequestException("Не более 20 тегов на задачу");
      // Serialize nullable-scope tag uniqueness without broad application-level race retries.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${org} || ':task-tags',0))::text`;
      let tag = await tx.tag.findFirst({
        where: {
          organizationId: org,
          projectId: row.projectId,
          name: { equals: String(data.name), mode: "insensitive" },
        },
      });
      if (!tag)
        tag = await tx.tag.create({
          data: {
            organizationId: org,
            projectId: row.projectId,
            name: String(data.name),
            color: "#B6A4FF",
          },
        });
      else if (tag.deletedAt)
        tag = await tx.tag.update({
          where: { id: tag.id },
          data: { deletedAt: null },
        });
      await tx.taskTag.upsert({
        where: {
          organizationId_taskId_tagId: {
            organizationId: org,
            taskId: id,
            tagId: tag.id,
          },
        },
        create: {
          organizationId: org,
          projectId: row.projectId,
          taskId: id,
          tagId: tag.id,
        },
        update: {},
      });
    } else if (op === "tags.delete") {
      const found = await tx.taskTag.deleteMany({
        where: { organizationId: org, taskId: id, tagId: childId },
      });
      if (!found.count) throw new NotFoundException("Тег не найден");
    } else throw new BadRequestException("Неизвестное действие");
    const updated = await tx.task.update({
      where: { id },
      data: changes,
      include,
    });
    await this.audit(tx, org, m, action, id, updated.version);
    // PHASE8: a new comment notifies the task's assignee/author who can see it (never the actor).
    // (The current task API has no assignee field yet, so ASSIGNMENT is reserved, not emitted.)
    if (op === "comments.create")
      await notifyTaskPeople(tx, org, m, updated, "COMMENT", [row.assigneeId, row.createdById]);
    if (row.projectId) {
      const p = await tx.project.update({
        where: { id: row.projectId },
        data: { version: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org,
          actorMemberId: m.id,
          action: "project.task.changed",
          resourceType: "Project",
          resourceId: p.id,
          requestId: randomUUID(),
          metadata: { version: p.version },
        },
      });
      await tx.outboxEvent.create({
        data: {
          organizationId: org,
          eventType: "project.task.changed",
          resourceId: p.id,
          resourceVersion: p.version,
        },
      });
    }
    return op === "delete"
      ? { deleted: true, id, version: updated.version }
      : dto(updated);
  }
}
