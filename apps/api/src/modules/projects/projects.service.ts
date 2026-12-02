import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { Prisma, Project } from "@prisma/client";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import * as S from "@taskflow/shared";
import {
  TenantDatabaseService,
  AuthorizedMembership,
} from "../../database/tenant-database.service";
import { TasksService, taskInclude, taskDto } from "../tasks/tasks.service";
import { accessProject, projectScope, Tx } from "./project-access";
const parse = <T>(s: z.ZodType<T>, data: unknown): T => {
  const r = s.safeParse(data);
  if (!r.success) throw new BadRequestException("Проверьте формат полей");
  return r.data;
};
type M = AuthorizedMembership;
function projectDto(
  p: Project & { role: string },
  total: number,
  done: number,
) {
  return {
    id: p.id,
    organizationId: p.organizationId,
    workspaceId: p.workspaceId,
    name: p.name,
    description: p.description,
    visibility: p.visibility,
    dueAt: p.dueAt,
    archivedAt: p.archivedAt,
    version: p.version,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    role: p.role,
    progress: {
      total,
      done,
      percent: total ? Math.round((done * 100) / total) : 0,
    },
  };
}
function pagination<T extends { id: string }>(
  rows: T[],
  q: { limit: number },
  fp: string,
) {
  const data = rows.slice(0, q.limit),
    hasMore = rows.length > q.limit;
  return {
    data,
    pageInfo: {
      hasMore,
      nextCursor: hasMore
        ? Buffer.from(JSON.stringify({ id: data.at(-1)!.id, fp })).toString(
            "base64url",
          )
        : null,
    },
  };
}
function cursor(q: { cursor?: string }, scope: unknown) {
  const fp = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  let id: string | undefined;
  if (q.cursor) {
    try {
      const v = z
        .strictObject({ id: z.uuid(), fp: z.literal(fp) })
        .parse(JSON.parse(Buffer.from(q.cursor, "base64url").toString()));
      id = v.id;
    } catch {
      throw new BadRequestException("Недействительный курсор");
    }
  }
  return { fp, id };
}
@Injectable()
export class ProjectsService {
  constructor(
    private readonly tenant: TenantDatabaseService,
    private readonly tasks: TasksService,
  ) {}
  run<T>(user: string, org: string, work: (tx: Tx, m: M) => Promise<T>) {
    return this.tenant.withOrganization(
      { userId: user, organizationId: org },
      work,
    );
  }
  async item(tx: Tx, org: string, m: M, id: string) {
    const p = await accessProject(tx, org, m, id);
    const [total, done] = await Promise.all([
      tx.task.count({
        where: { organizationId: org, projectId: id, deletedAt: null },
      }),
      tx.task.count({
        where: {
          organizationId: org,
          projectId: id,
          deletedAt: null,
          status: "DONE",
        },
      }),
    ]);
    return projectDto(p, total, done);
  }
  async bump(tx: Tx, org: string, m: M, id: string, action: string) {
    const p = await tx.project.update({
      where: { id },
      data: { version: { increment: 1 } },
    });
    await this.audit(tx, org, m, id, action, p.version);
  }
  async audit(
    tx: Tx,
    org: string,
    m: M,
    id: string,
    action: string,
    version: number,
    resourceType = "Project",
  ) {
    await tx.auditLog.create({
      data: {
        organizationId: org,
        actorMemberId: m.id,
        resourceType,
        resourceId: id,
        action,
        requestId: randomUUID(),
        metadata: { version },
      },
    });
    await tx.outboxEvent.create({
      data: {
        organizationId: org,
        resourceId: id,
        eventType: action,
        resourceVersion: version,
      },
    });
  }
  async column(tx: Tx, org: string, projectId: string, id?: string) {
    const c = await tx.projectColumn.findFirst({
      where: { organizationId: org, projectId, ...(id ? { id } : {}) },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    if (!c) throw new NotFoundException("Колонка не найдена");
    return c;
  }
  async boardTask(tx: Tx, org: string, projectId: string, id: string) {
    const t = await tx.task.findFirst({
      where: { id, organizationId: org, projectId, deletedAt: null },
      include: taskInclude,
    });
    if (!t) throw new NotFoundException("Задача не найдена");
    return {
      ...taskDto(t),
      columnId: t.columnId,
      position: t.position.toString(),
    };
  }
  async dispatch(
    tx: Tx,
    org: string,
    m: M,
    method: string,
    parts: string[],
    body: unknown,
    query: unknown,
  ): Promise<unknown> {
    const [resource, id, kind, child, sub, edge] = parts;
    const route = parts
      .map((v, i) =>
        i === 1 || (i === 3 && v !== "order" && v !== "move") || i === 5
          ? ":id"
          : v,
      )
      .join("/");
    const routes: Record<string, string[]> = {
      workspaces: ["GET", "POST"],
      projects: ["GET", "POST"],
      "projects/:id": ["GET", "PATCH", "DELETE"],
      "projects/:id/board": ["GET"],
      "projects/:id/board/move": ["PATCH"],
      "projects/:id/columns": ["POST"],
      "projects/:id/columns/order": ["PATCH"],
      "projects/:id/columns/:id": ["PATCH", "DELETE"],
      "projects/:id/members": ["GET", "POST"],
      "projects/:id/members/:id": ["PATCH", "DELETE"],
      "projects/:id/activity": ["GET"],
      "projects/:id/tasks": ["POST"],
      "projects/:id/tasks/:id/attach": ["POST"],
      "projects/:id/tasks/:id/dependencies": ["GET", "POST"],
      "projects/:id/tasks/:id/dependencies/:id": ["DELETE"],
    };
    if (!routes[route]?.includes(method)) throw new NotFoundException();
    if (resource === "workspaces" && !id) {
      if (method === "GET") {
        const q = parse(S.projectPageSchema, query),
          c = cursor(q, { org, m: m.id, resource });
        const rows = await tx.workspace.findMany({
          where: {
            organizationId: org,
            deletedAt: null,
            OR: [
              { visibility: "ORGANIZATION" },
              { workspaceMemberRows: { some: { memberId: m.id } } },
            ],
            ...(c.id ? { id: { gt: c.id } } : {}),
          },
          orderBy: { id: "asc" },
          take: q.limit + 1,
          select: { id: true, name: true, visibility: true },
        });
        return pagination(rows, q, c.fp);
      }
      if (method === "POST") {
        if (m.role === "GUEST") throw new ForbiddenException();
        const input = parse(S.workspaceCreateSchema, body);
        const w = await tx.workspace.create({
          data: {
            organizationId: org,
            name: input.name,
            slug: randomUUID(),
            visibility: "ORGANIZATION",
          },
        });
        await tx.workspaceMember.create({
          data: {
            organizationId: org,
            workspaceId: w.id,
            memberId: m.id,
            role: "ADMIN",
          },
        });
        await this.audit(tx, org, m, w.id, "workspace.created", 1, "Workspace");
        return { id: w.id, name: w.name, visibility: w.visibility };
      }
    }
    if (resource !== "projects") throw new NotFoundException();
    if (!id && method === "GET") {
      const q = parse(S.projectQuerySchema, query),
        c = cursor(q, { org, m: m.id, q: q.q });
      const rows = await tx.project.findMany({
        where: {
          ...projectScope(org, m),
          ...(q.q
            ? {
                name: {
                  contains: q.q.replace(/[\\%_]/g, "\\$&"),
                  mode: "insensitive",
                },
              }
            : {}),
          ...(c.id ? { id: { gt: c.id } } : {}),
        },
        orderBy: { id: "asc" },
        take: q.limit + 1,
        include: {
          projectMemberRows: { where: { memberId: m.id }, take: 1 },
          _count: { select: { taskRows: { where: { deletedAt: null } } } },
        },
      });
      const page = pagination(rows, q, c.fp);
      const completed = await tx.task.groupBy({
        by: ["projectId"],
        where: {
          organizationId: org,
          projectId: { in: page.data.map((p) => p.id) },
          deletedAt: null,
          status: "DONE",
        },
        _count: true,
      });
      const done = new Map(completed.map((r) => [r.projectId, r._count]));
      return {
        ...page,
        data: page.data.map((p) =>
          projectDto(
            {
              ...p,
              role:
                m.role === "GUEST"
                  ? "VIEWER"
                  : (p.projectMemberRows[0]?.role ?? "VIEWER"),
            },
            p._count.taskRows,
            done.get(p.id) ?? 0,
          ),
        ),
      };
    }
    if (!id && method === "POST") {
      if (m.role === "GUEST") throw new ForbiddenException();
      const input = parse(S.projectCreateSchema, body);
      const w = await tx.workspace.findFirst({
        where: {
          id: input.workspaceId,
          organizationId: org,
          deletedAt: null,
          OR: [
            { visibility: "ORGANIZATION" },
            { workspaceMemberRows: { some: { memberId: m.id } } },
          ],
        },
      });
      if (!w) throw new NotFoundException("Рабочее пространство недоступно");
      await tx.workspaceMember.upsert({
        where: {
          organizationId_workspaceId_memberId: {
            organizationId: org,
            workspaceId: w.id,
            memberId: m.id,
          },
        },
        create: { organizationId: org, workspaceId: w.id, memberId: m.id },
        update: {},
      });
      const p = await tx.project.create({
        data: { ...input, organizationId: org, ownerMemberId: m.id },
      });
      await tx.projectMember.create({
        data: {
          organizationId: org,
          workspaceId: w.id,
          projectId: p.id,
          memberId: m.id,
          role: "MANAGER",
        },
      });
      for (const [i, name] of ["К выполнению", "В работе", "Готово"].entries())
        await tx.projectColumn.create({
          data: {
            organizationId: org,
            projectId: p.id,
            name,
            position: i,
            status: (["TODO", "IN_PROGRESS", "DONE"] as const)[i],
          },
        });
      await this.audit(tx, org, m, p.id, "project.created", 1);
      return this.item(tx, org, m, p.id);
    }
    if (!id) throw new NotFoundException();
    parse(z.uuid(), id);
    if (
      child &&
      !(kind === "columns" && child === "order") &&
      !(kind === "board" && child === "move")
    )
      parse(z.uuid(), child);
    if (edge) parse(z.uuid(), edge);
    if (parts.length > 6) throw new NotFoundException();
    if (method === "GET") {
      const readable = await accessProject(tx, org, m, id);
      if (!kind) return this.item(tx, org, m, id);
      if (kind === "board" && !child) {
        const q = parse(S.boardQuerySchema, query),
          c = cursor(q, {
            org,
            id,
            version: readable.version,
            q: q.q,
            priority: q.priority,
          });
        let after: Prisma.TaskWhereInput = {};
        if (c.id) {
          const anchor = await tx.task.findFirst({
            where: {
              id: c.id,
              organizationId: org,
              projectId: id,
              deletedAt: null,
            },
          });
          if (!anchor) throw new BadRequestException("Обновите доску");
          after = {
            OR: [
              { position: { gt: anchor.position } },
              { position: anchor.position, id: { gt: anchor.id } },
            ],
          };
        }
        const rows = await tx.task.findMany({
          where: {
            organizationId: org,
            projectId: id,
            deletedAt: null,
            ...(q.priority ? { priority: q.priority } : {}),
            ...(q.q
              ? {
                  title: {
                    contains: q.q.replace(/[\\%_]/g, "\\$&"),
                    mode: "insensitive",
                  },
                }
              : {}),
            ...after,
          },
          include: taskInclude,
          orderBy: [{ position: "asc" }, { id: "asc" }],
          take: q.limit + 1,
        });
        const page = pagination(rows, q, c.fp);
        const columns = await tx.projectColumn.findMany({
          where: { organizationId: org, projectId: id },
          orderBy: [{ position: "asc" }, { id: "asc" }],
          select: { id: true, name: true, status: true, position: true },
        });
        return {
          project: await this.item(tx, org, m, id),
          columns,
          tasks: page.data.map((t) => ({
            ...taskDto(t),
            columnId: t.columnId,
            position: t.position.toString(),
          })),
          pageInfo: page.pageInfo,
        };
      }
      if ((kind === "members" || kind === "activity") && !child) {
        const q = parse(S.projectPageSchema, query),
          c = cursor(q, { org, id, kind });
        if (kind === "members") {
          const rows = await tx.projectMember.findMany({
            where: {
              organizationId: org,
              projectId: id,
              workspaceMember: {
                member: { status: "ACTIVE", user: { deletedAt: null } },
              },
              ...(c.id ? { id: { gt: c.id } } : {}),
            },
            include: {
              workspaceMember: {
                include: { member: { include: { user: true } } },
              },
            },
            orderBy: { id: "asc" },
            take: q.limit + 1,
          });
          return pagination(
            rows.map((r) => ({
              id: r.id,
              memberId: r.memberId,
              role: r.role,
              displayName: r.workspaceMember.member.user.displayName,
              email: r.workspaceMember.member.user.email,
            })),
            q,
            c.fp,
          );
        }
        const rows = await tx.auditLog.findMany({
          where: {
            organizationId: org,
            resourceId: id,
            resourceType: "Project",
            ...(c.id ? { id: { gt: c.id } } : {}),
          },
          orderBy: { id: "asc" },
          take: q.limit + 1,
          select: { id: true, action: true, createdAt: true },
        });
        return pagination(rows, q, c.fp);
      }
      if (kind === "tasks" && child && sub === "dependencies" && !edge) {
        await this.boardTask(tx, org, id, child);
        const rows = await tx.taskDependency.findMany({
          where: {
            organizationId: org,
            projectId: id,
            taskId: child,
            dependsOn: { deletedAt: null },
          },
          take: 50,
          orderBy: { id: "asc" },
          include: { dependsOn: { select: { title: true } } },
        });
        return {
          data: rows.map((r) => ({
            id: r.id,
            dependsOnTaskId: r.dependsOnTaskId,
            title: r.dependsOn.title,
          })),
        };
      }
      throw new NotFoundException();
    }
    const base = parse(
      z.object({ version: S.projectVersionSchema.shape.version }),
      body,
    );
    const manager = !kind || kind === "members" || kind === "columns";
    const p = await accessProject(tx, org, m, id, true, manager, base.version);
    const deleting =
      !kind && method === "DELETE"
        ? await this.item(tx, org, m, id)
        : undefined;
    let taskId: string | undefined;
    let action = "project.updated";
    if (!kind && method === "PATCH") {
      const {
        version: _v,
        archived,
        ...input
      } = parse(S.projectUpdateSchema, body);
      void _v;
      await tx.project.update({
        where: { id },
        data: {
          ...input,
          ...(archived !== undefined
            ? { archivedAt: archived ? new Date() : null }
            : {}),
        },
      });
    } else if (!kind && method === "DELETE") {
      parse(S.projectVersionSchema, body);
      await tx.project.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      action = "project.deleted";
    } else if (kind === "columns") {
      if (!child && method === "POST") {
        const input = parse(S.projectColumnCreateSchema, body);
        if (
          (await tx.projectColumn.count({
            where: { organizationId: org, projectId: id },
          })) >= 20
        )
          throw new BadRequestException("Не более 20 колонок");
        if (
          await tx.projectColumn.findFirst({
            where: { organizationId: org, projectId: id, name: input.name },
          })
        )
          throw new ConflictException("Имя занято");
        const max = await tx.projectColumn.aggregate({
          where: { organizationId: org, projectId: id },
          _max: { position: true },
        });
        await tx.projectColumn.create({
          data: {
            organizationId: org,
            projectId: id,
            name: input.name,
            status: input.status,
            position: Number(max._max.position ?? -1) + 1,
          },
        });
      } else if (child === "order" && method === "PATCH") {
        const input = parse(S.projectColumnOrderSchema, body),
          rows = await tx.projectColumn.findMany({
            where: { organizationId: org, projectId: id },
          });
        if (
          new Set(input.columnIds).size !== rows.length ||
          input.columnIds.length !== rows.length ||
          rows.some((r) => !input.columnIds.includes(r.id))
        )
          throw new BadRequestException("Укажите все колонки");
        for (const [i, columnId] of input.columnIds.entries())
          await tx.projectColumn.update({
            where: { id: columnId },
            data: { position: i },
          });
      } else if (child && (method === "PATCH" || method === "DELETE")) {
        await this.column(tx, org, id, child);
        if (method === "DELETE") {
          parse(S.projectVersionSchema, body);
          // Even deleted tasks keep their FK: detach them before deleting an empty column.
          if (
            await tx.task.count({
              where: {
                organizationId: org,
                projectId: id,
                columnId: child,
                deletedAt: null,
              },
            })
          )
            throw new ConflictException("Колонка не пуста");
          if (
            (await tx.projectColumn.count({
              where: { organizationId: org, projectId: id },
            })) <= 1
          )
            throw new ConflictException("Нужна хотя бы одна колонка");
          await tx.task.updateMany({
            where: { organizationId: org, projectId: id, columnId: child },
            data: { columnId: null },
          });
          await tx.projectColumn.delete({ where: { id: child } });
        } else {
          const { version: _v, ...input } = parse(
            S.projectColumnUpdateSchema,
            body,
          );
          void _v;
          if (
            input.name &&
            (await tx.projectColumn.findFirst({
              where: {
                organizationId: org,
                projectId: id,
                name: input.name,
                id: { not: child },
              },
            }))
          )
            throw new ConflictException("Имя занято");
          await tx.projectColumn.update({ where: { id: child }, data: input });
          if (input.status)
            await tx.task.updateMany({
              where: {
                organizationId: org,
                projectId: id,
                columnId: child,
                deletedAt: null,
              },
              data: {
                status: input.status,
                completedAt: input.status === "DONE" ? new Date() : null,
                version: { increment: 1 },
              },
            });
        }
      } else throw new NotFoundException();
      action = "project.columns.changed";
    } else if (kind === "members") {
      if (!child && method === "POST") {
        const input = parse(S.projectMemberCreateSchema, body);
        const candidate = await tx.organizationMember.findFirst({
          where: {
            organizationId: org,
            status: "ACTIVE",
            user: { email: input.email, deletedAt: null },
          },
        });
        const unavailable = () =>
          new BadRequestException("Участник недоступен");
        if (!candidate) throw unavailable();
        const w = await tx.workspace.findFirst({
          where: {
            id: p.workspaceId,
            organizationId: org,
            deletedAt: null,
            OR: [
              { visibility: "ORGANIZATION" },
              { workspaceMemberRows: { some: { memberId: candidate.id } } },
            ],
          },
        });
        if (!w) throw unavailable();
        await tx.workspaceMember.upsert({
          where: {
            organizationId_workspaceId_memberId: {
              organizationId: org,
              workspaceId: p.workspaceId,
              memberId: candidate.id,
            },
          },
          create: {
            organizationId: org,
            workspaceId: p.workspaceId,
            memberId: candidate.id,
            role: "VIEWER",
          },
          update: {},
        });
        if (
          await tx.projectMember.findFirst({
            where: {
              organizationId: org,
              projectId: id,
              memberId: candidate.id,
            },
          })
        )
          throw new ConflictException("Участник уже добавлен");
        await tx.projectMember.create({
          data: {
            organizationId: org,
            workspaceId: p.workspaceId,
            projectId: id,
            memberId: candidate.id,
            role: input.role,
          },
        });
      } else if (child && (method === "PATCH" || method === "DELETE")) {
        if (method === "DELETE") parse(S.projectVersionSchema, body);
        const existing = await tx.projectMember.findFirst({
          where: { organizationId: org, projectId: id, memberId: child },
        });
        if (!existing) throw new NotFoundException();
        const role =
          method === "PATCH"
            ? parse(S.projectMemberUpdateSchema, body).role
            : undefined;
        if (
          existing.role === "MANAGER" &&
          role !== "MANAGER" &&
          (await tx.projectMember.count({
            where: {
              organizationId: org,
              projectId: id,
              memberId: { not: child },
              role: "MANAGER",
              workspaceMember: {
                member: {
                  status: "ACTIVE",
                  role: { not: "GUEST" },
                  user: { deletedAt: null },
                },
              },
            },
          })) === 0
        )
          throw new ConflictException("Нельзя удалить последнего руководителя");
        if (method === "DELETE")
          await tx.projectMember.delete({ where: { id: existing.id } });
        else
          await tx.projectMember.update({
            where: { id: existing.id },
            data: { role },
          });
      } else throw new NotFoundException();
      action = "project.members.changed";
    } else if (kind === "tasks" && child && sub === "dependencies") {
      await this.boardTask(tx, org, id, child);
      if (method === "POST" && !edge) {
        const input = parse(S.projectDependencySchema, body);
        await this.boardTask(tx, org, id, input.dependsOnTaskId);
        if (input.dependsOnTaskId === child)
          throw new BadRequestException("Циклическая зависимость");
        if (
          (await tx.taskDependency.count({
            where: { organizationId: org, projectId: id, taskId: child },
          })) >= 50
        )
          throw new BadRequestException("Не более 50 зависимостей");
        const cycle = await tx.$queryRaw<
          { id: string }[]
        >`WITH RECURSIVE reachable(id) AS (
          SELECT ${input.dependsOnTaskId}::uuid UNION
          SELECT d."dependsOnTaskId" FROM "TaskDependency" d JOIN reachable r ON d."taskId"=r.id
          WHERE d."organizationId"=${org}::uuid AND d."projectId"=${id}::uuid
        ) SELECT id FROM reachable WHERE id=${child}::uuid`;
        if (cycle.length)
          throw new BadRequestException("Циклическая зависимость");
        if (
          await tx.taskDependency.findFirst({
            where: {
              organizationId: org,
              taskId: child,
              dependsOnTaskId: input.dependsOnTaskId,
            },
          })
        )
          throw new ConflictException("Зависимость уже существует");
        await tx.taskDependency.create({
          data: {
            organizationId: org,
            projectId: id,
            taskId: child,
            dependsOnTaskId: input.dependsOnTaskId,
          },
        });
      } else if (method === "DELETE" && edge) {
        parse(S.projectVersionSchema, body);
        if (
          !(
            await tx.taskDependency.deleteMany({
              where: {
                id: edge,
                organizationId: org,
                projectId: id,
                taskId: child,
              },
            })
          ).count
        )
          throw new NotFoundException();
      } else throw new NotFoundException();
      action = "project.dependencies.changed";
    } else if (
      kind === "tasks" &&
      method === "POST" &&
      (!child || sub === "attach")
    ) {
      if (
        (await tx.task.count({
          where: { organizationId: org, projectId: id, deletedAt: null },
        })) >= 2000
      )
        throw new BadRequestException("Не более 2000 задач в проекте");
      const input = child
        ? parse(S.projectTaskAttachSchema, body)
        : parse(S.projectTaskCreateSchema, body);
      const col = await this.column(tx, org, id, input.columnId);
      const max = await tx.task.aggregate({
        where: { organizationId: org, projectId: id, deletedAt: null },
        _max: { position: true },
      });
      const data = {
        projectId: id,
        columnId: col.id,
        status: col.status,
        completedAt: col.status === "DONE" ? new Date() : null,
        position: Number(max._max.position ?? -1) + 1,
      };
      if (child) {
        await tx.$queryRaw`SELECT id FROM "Task" WHERE id=${child}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
        const t = await tx.task.findFirst({
          where: {
            id: child,
            organizationId: org,
            projectId: null,
            deletedAt: null,
          },
        });
        if (!t) throw new NotFoundException();
        if (t.createdById !== m.id && m.role !== "ADMIN" && m.role !== "OWNER")
          throw new ForbiddenException();
        if (!("taskVersion" in input) || t.version !== input.taskVersion)
          throw new ConflictException();
        // TaskTag's project composite FK is nullable for standalone tags; preserve links and children.
        await tx.task.update({
          where: { id: child },
          data: { ...data, version: { increment: 1 } },
        });
        taskId = child;
      } else {
        const v = parse(S.projectTaskCreateSchema, body);
        const t = await tx.task.create({
          data: {
            ...data,
            organizationId: org,
            createdById: m.id,
            title: v.title,
            description: v.description,
            priority: v.priority,
            dueAt: v.dueAt,
          },
        });
        taskId = t.id;
      }
      action = child ? "project.task.attached" : "project.task.created";
    } else if (kind === "board" && child === "move" && method === "PATCH") {
      const input = parse(S.boardMoveSchema, body),
        col = await this.column(tx, org, id, input.columnId);
      await this.boardTask(tx, org, id, input.taskId);
      if (input.beforeTaskId === input.taskId) throw new BadRequestException();
      const rows = await tx.task.findMany({
        where: { organizationId: org, projectId: id, deletedAt: null },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, columnId: true },
      });
      const remaining = rows.filter((t) => t.id !== input.taskId);
      const before = input.beforeTaskId
        ? remaining.findIndex(
            (t) => t.id === input.beforeTaskId && t.columnId === col.id,
          )
        : -1;
      if (input.beforeTaskId && before < 0) throw new NotFoundException();
      const at = before < 0 ? remaining.length : before;
      remaining.splice(at, 0, { id: input.taskId, columnId: col.id });
      await tx.$executeRaw`UPDATE "Task" t SET position = ordering.n - 1
        FROM unnest(ARRAY[${Prisma.join(remaining.map((t) => t.id))}]::uuid[]) WITH ORDINALITY AS ordering(id,n)
        WHERE t.id=ordering.id AND t."organizationId"=${org}::uuid AND t."projectId"=${id}::uuid`;
      await tx.task.update({
        where: { id: input.taskId },
        data: {
          columnId: col.id,
          status: col.status,
          completedAt: col.status === "DONE" ? new Date() : null,
          version: { increment: 1 },
        },
      });
      taskId = input.taskId;
      action = "project.board.moved";
    } else throw new NotFoundException();
    await this.bump(tx, org, m, id, action);
    // A caller may have deliberately removed their own access; return the committed aggregate safely.
    if (deleting) {
      const saved = await tx.project.findUniqueOrThrow({ where: { id } });
      return {
        ...deleting,
        version: saved.version,
        updatedAt: saved.updatedAt,
      };
    }
    let project;
    try {
      project = await this.item(tx, org, m, id);
    } catch (e) {
      if (
        !(e instanceof NotFoundException) ||
        action !== "project.members.changed"
      )
        throw e;
      const total = await tx.task.count({
        where: { organizationId: org, projectId: id, deletedAt: null },
      });
      const done = await tx.task.count({
        where: {
          organizationId: org,
          projectId: id,
          deletedAt: null,
          status: "DONE",
        },
      });
      const saved = await tx.project.findUniqueOrThrow({ where: { id } });
      project = projectDto({ ...saved, role: "VIEWER" }, total, done);
    }
    return taskId
      ? { project, task: await this.boardTask(tx, org, id, taskId) }
      : project;
  }
}
