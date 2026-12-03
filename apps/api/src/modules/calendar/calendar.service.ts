import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import {
  Prisma,
  CalendarEvent,
  Task,
  RecurrenceRule,
  CalendarException,
} from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  calendarEventCreateSchema,
  calendarItemUpdateSchema,
  calendarItemDeleteSchema,
  calendarRangeSchema,
  calendarRecurrenceFromString,
  calendarRecurrenceToString,
  calendarUtcToLocal,
  calendarLocalToUtc,
  expandCalendarRecurrence,
  type CalendarItem,
  type CalendarRecurrence,
} from "@taskflow/shared";
import {
  TenantDatabaseService,
  AuthorizedMembership,
} from "../../database/tenant-database.service";
import { accessProject, projectScope } from "../projects/project-access";
import { requireTaskWriter, requireTaskOwner } from "../tasks/task-policy";

type Tx = Prisma.TransactionClient;
type Create = z.infer<typeof calendarEventCreateSchema>;
type Update = z.infer<typeof calendarItemUpdateSchema>;
type Delete = z.infer<typeof calendarItemDeleteSchema>;
type Range = z.infer<typeof calendarRangeSchema>;
type Source = (CalendarEvent | Task) & {
  recurrenceRule: RecurrenceRule | null;
};
const SOURCE_LIMIT = 1000,
  EXCEPTION_LIMIT = 5000,
  ITEM_LIMIT = 20000;
const missing = () => new NotFoundException("Запись календаря не найдена");
const bounds = () =>
  new BadRequestException(
    "Слишком много записей календаря: сузьте диапазон или выберите проект",
  );
function workspaceScope(
  org: string,
  m: AuthorizedMembership,
): Prisma.WorkspaceWhereInput {
  return {
    organizationId: org,
    deletedAt: null,
    OR: [
      { visibility: "ORGANIZATION" },
      { workspaceMemberRows: { some: { memberId: m.id } } },
    ],
  };
}
function rule(row: Source): CalendarRecurrence | null {
  return row.recurrenceRule
    ? calendarRecurrenceFromString(row.recurrenceRule.rrule)
    : null;
}
function sameRule(a: CalendarRecurrence | null, b: CalendarRecurrence | null) {
  return (
    (a ? calendarRecurrenceToString(a) : null) ===
    (b ? calendarRecurrenceToString(b) : null)
  );
}
function validateRule(
  recurrence: CalendarRecurrence | null,
  startsAt: string | undefined,
) {
  if (
    recurrence &&
    (!startsAt ||
      (recurrence.until && Date.parse(recurrence.until) < Date.parse(startsAt)))
  )
    throw new BadRequestException(
      "Окончание повторений не может быть раньше начала серии",
    );
}
function start(row: Source) {
  return "startsAt" in row ? row.startsAt : row.dueAt!;
}
function end(row: Source) {
  return "endsAt" in row ? row.endsAt : new Date(row.dueAt!.getTime() + 1);
}
function zone(row: Source) {
  return "timeZone" in row ? row.timeZone : row.calendarTimeZone;
}
function iso(d: Date) {
  return d.toISOString();
}
function allDayEnd(row: Source, startsAt: string) {
  const tz = zone(row);
  return shiftedDayEnd(iso(start(row)), iso(end(row)), startsAt, tz);
}
function shiftedDayEnd(
  oldStart: string,
  oldEnd: string,
  startsAt: string,
  tz: string,
) {
  const first = calendarUtcToLocal(oldStart, tz).slice(0, 10);
  const last = calendarUtcToLocal(oldEnd, tz).slice(0, 10);
  const days = (Date.parse(last) - Date.parse(first)) / 86400000;
  const date = calendarUtcToLocal(startsAt, tz).slice(0, 10);
  const next = new Date(Date.parse(date) + days * 86400000)
    .toISOString()
    .slice(0, 10);
  return calendarLocalToUtc(next + "T00:00", tz);
}
function validateEvent(
  startsAt: string,
  endsAt: string,
  timeZone: string,
  allDay: boolean,
) {
  const duration = Date.parse(endsAt) - Date.parse(startsAt);
  if (!(duration > 0) || duration > 366 * 86400000)
    throw new BadRequestException("Событие должно длиться от 1 мс до 366 дней");
  if (
    allDay &&
    [startsAt, endsAt].some(
      (d) =>
        !calendarUtcToLocal(d, timeZone).endsWith("T00:00") ||
        Date.parse(d) % 60000 !== 0,
    )
  )
    throw new BadRequestException(
      "Событие на весь день начинается и заканчивается в местную полночь",
    );
}
function expand(row: Source, from: string, to: string) {
  try {
    const allDay = "allDay" in row && row.allDay;
    const windows: { from: string; to: string }[] = [];
    if (allDay) {
      // DST/date-line margin must not turn a valid 62-day public range into
      // an invalid >62-day engine request. Chunk and deduplicate explicitly.
      for (let at = Date.parse(from); at < Date.parse(to); at += 58 * 86400000)
        windows.push({
          from: iso(new Date(at - 2 * 86400000)),
          to: iso(
            new Date(
              Math.min(at + 58 * 86400000, Date.parse(to)) + 2 * 86400000,
            ),
          ),
        });
    } else windows.push({ from, to });
    const unique = new Map<
      string,
      { startsAt: string; endsAt: string; originalStartAt: string }
    >();
    for (const window of windows)
      for (const o of expandCalendarRecurrence({
        startsAt: iso(start(row)),
        endsAt: iso(end(row)),
        timeZone: zone(row),
        recurrence: rule(row),
        ...window,
        max: 10000,
      }))
        unique.set(o.originalStartAt, o);
    if (unique.size > 10000) throw bounds();
    return [...unique.values()]
      .map((o) => (allDay ? { ...o, endsAt: allDayEnd(row, o.startsAt) } : o))
      .filter(
        (o) =>
          Date.parse(o.startsAt) < Date.parse(to) &&
          Date.parse(o.endsAt) > Date.parse(from),
      );
  } catch {
    throw new BadRequestException(
      "Невозможно развернуть повторения в заданных пределах; сузьте диапазон или измените правило",
    );
  }
}
@Injectable()
export class CalendarService {
  constructor(private readonly tenant: TenantDatabaseService) {}
  run<T>(
    userId: string,
    organizationId: string,
    work: (tx: Tx, m: AuthorizedMembership) => Promise<T>,
  ) {
    return this.tenant.withOrganization({ userId, organizationId }, work);
  }
  async preferences(tx: Tx, userId: string, timeZone?: string) {
    const settings = timeZone
      ? await tx.userSettings.upsert({
          where: { userId },
          create: { userId, timeZone },
          update: { timeZone },
        })
      : await tx.userSettings.findUnique({ where: { userId } });
    return { timeZone: settings?.timeZone ?? "UTC" };
  }
  private async audit(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    source: "EVENT" | "TASK",
    id: string,
    version: number,
    action: string,
  ) {
    await tx.auditLog.create({
      data: {
        organizationId: org,
        actorMemberId: m.id,
        resourceType: source === "EVENT" ? "CalendarEvent" : "Task",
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
  private async projectChanged(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    projectId: string | null,
  ) {
    if (!projectId) return;
    const p = await tx.project.update({
      where: { id: projectId },
      data: { version: { increment: 1 } },
    });
    await tx.auditLog.create({
      data: {
        organizationId: org,
        actorMemberId: m.id,
        resourceType: "Project",
        resourceId: p.id,
        action: "project.calendar.changed",
        requestId: randomUUID(),
        metadata: { version: p.version },
      },
    });
    await tx.outboxEvent.create({
      data: {
        organizationId: org,
        resourceId: p.id,
        eventType: "project.calendar.changed",
        resourceVersion: p.version,
      },
    });
  }
  private async workspace(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    id: string,
    write = false,
  ) {
    const w = await tx.workspace.findFirst({
      where: { ...workspaceScope(org, m), id },
    });
    if (!w) throw missing();
    // PHASE7: an archived workspace is read-only for calendar writes.
    if (write && w.archivedAt) throw new ConflictException("Пространство в архиве");
    return w;
  }
  private async recurrence(
    tx: Tx,
    org: string,
    recurrence: CalendarRecurrence | null,
    timeZone: string,
  ) {
    if (!recurrence) return null;
    return (
      await tx.recurrenceRule.create({
        data: {
          organizationId: org,
          rrule: calendarRecurrenceToString(recurrence),
          timeZone,
          untilAt: recurrence.until ? new Date(recurrence.until) : null,
          occurrenceCount: recurrence.count ?? null,
        },
      })
    ).id;
  }
  private dto(
    row: Source,
    source: "EVENT" | "TASK",
    occurrence: { startsAt: string; endsAt: string; originalStartAt: string },
    editable: boolean,
    exception?: CalendarException,
  ): CalendarItem {
    return {
      id: row.id,
      source,
      occurrenceId: `${source}:${row.id}:${occurrence.originalStartAt}`,
      originalStartAt: occurrence.originalStartAt,
      startsAt: exception?.startsAt
        ? iso(exception.startsAt)
        : occurrence.startsAt,
      endsAt: exception?.endsAt ? iso(exception.endsAt) : occurrence.endsAt,
      title: exception?.title ?? row.title,
      description: exception?.description ?? row.description,
      timeZone: zone(row),
      allDay: exception?.allDay ?? ("allDay" in row ? row.allDay : false),
      projectId: row.projectId,
      workspaceId: "workspaceId" in row ? row.workspaceId : null,
      version: row.version,
      editable,
      recurrence: rule(row),
      isException: !!exception,
      ...(source === "TASK"
        ? { status: exception?.status ?? (row as Task).status }
        : {}),
    };
  }
  async create(tx: Tx, org: string, m: AuthorizedMembership, data: Create) {
    requireTaskWriter(m);
    if (data.projectId) {
      const p = await accessProject(tx, org, m, data.projectId, true);
      if (p.workspaceId !== data.workspaceId) throw missing();
    }
    await this.workspace(tx, org, m, data.workspaceId, true);
    validateEvent(
      data.startsAt,
      data.endsAt,
      data.timeZone,
      data.allDay ?? false,
    );
    validateRule(data.recurrence ?? null, data.startsAt);
    const recurrenceRuleId = await this.recurrence(
      tx,
      org,
      data.recurrence ?? null,
      data.timeZone,
    );
    const row = await tx.calendarEvent.create({
      data: {
        organizationId: org,
        workspaceId: data.workspaceId,
        projectId: data.projectId ?? null,
        ownerMemberId: m.id,
        title: data.title,
        description: data.description,
        startsAt: new Date(data.startsAt),
        endsAt: new Date(data.endsAt),
        timeZone: data.timeZone,
        allDay: data.allDay ?? false,
        recurrenceRuleId,
      },
      include: { recurrenceRule: true },
    });
    await this.audit(
      tx,
      org,
      m,
      "EVENT",
      row.id,
      row.version,
      "calendar.event.create",
    );
    await this.projectChanged(tx, org, m, row.projectId);
    return this.dto(
      row,
      "EVENT",
      {
        startsAt: iso(row.startsAt),
        endsAt: iso(row.endsAt),
        originalStartAt: iso(row.startsAt),
      },
      true,
    );
  }
  async list(tx: Tx, org: string, m: AuthorizedMembership, q: Range) {
    if (q.projectId) await accessProject(tx, org, m, q.projectId);
    const eventWhere: Prisma.CalendarEventWhereInput = {
      organizationId: org,
      deletedAt: null,
      workspace: workspaceScope(org, m),
      ...(q.projectId ? { projectId: q.projectId } : {}),
      AND: [
        { OR: [{ projectId: null }, { project: projectScope(org, m) }] },
        {
          OR: [
            {
              startsAt: { lt: new Date(q.to) },
              endsAt: { gt: new Date(q.from) },
            },
            {
              recurrenceRuleId: { not: null },
              startsAt: { lt: new Date(q.to) },
            },
            {
              calendarExceptionRows: {
                some: {
                  canceled: false,
                  startsAt: { lt: new Date(q.to) },
                  endsAt: { gt: new Date(q.from) },
                },
              },
            },
          ],
        },
        {
          OR: [
            { taskId: null },
            { task: { deletedAt: null, status: { not: "CANCELED" } } },
          ],
        },
      ],
    };
    const taskWhere: Prisma.TaskWhereInput = {
      organizationId: org,
      deletedAt: null,
      dueAt: { not: null },
      status: { not: "CANCELED" },
      ...(q.projectId ? { projectId: q.projectId } : {}),
      AND: [
        { OR: [{ projectId: null }, { project: projectScope(org, m) }] },
        {
          OR: [
            { dueAt: { gte: new Date(q.from), lt: new Date(q.to) } },
            { recurrenceRuleId: { not: null }, dueAt: { lt: new Date(q.to) } },
            {
              calendarExceptionRows: {
                some: {
                  canceled: false,
                  startsAt: { lt: new Date(q.to) },
                  endsAt: { gt: new Date(q.from) },
                },
              },
            },
          ],
        },
      ],
    };
    // Fetch every authorized source, bounded with explicit failure, never take-and-drop.
    const [events, tasks] = await Promise.all([
      tx.calendarEvent.findMany({
        where: eventWhere,
        include: { recurrenceRule: true },
        take: SOURCE_LIMIT + 1,
      }),
      tx.task.findMany({
        where: taskWhere,
        include: { recurrenceRule: true },
        take: SOURCE_LIMIT + 1,
      }),
    ]);
    if (events.length + tasks.length > SOURCE_LIMIT) throw bounds();
    const projectIds = [
      ...new Set(
        [...events, ...tasks].flatMap((r) =>
          r.projectId ? [r.projectId] : [],
        ),
      ),
    ];
    const [projects, exceptions] = await Promise.all([
      tx.project.findMany({
        where: { ...projectScope(org, m), id: { in: projectIds } },
        select: {
          id: true,
          workspaceId: true,
          archivedAt: true,
          projectMemberRows: {
            where: { memberId: m.id },
            select: { role: true },
          },
        },
      }),
      tx.calendarException.findMany({
        where: {
          organizationId: org,
          OR: [
            { eventId: { in: events.map((r) => r.id) } },
            { taskId: { in: tasks.map((r) => r.id) } },
          ],
        },
        take: EXCEPTION_LIMIT + 1,
      }),
    ]);
    if (exceptions.length > EXCEPTION_LIMIT) throw bounds();
    const bySource = new Map<string, CalendarException[]>();
    for (const e of exceptions) {
      const key = e.eventId ? `EVENT:${e.eventId}` : `TASK:${e.taskId!}`;
      bySource.set(key, [...(bySource.get(key) ?? []), e]);
    }
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const items: CalendarItem[] = [];
    for (const [source, rows] of [
      ["EVENT", events],
      ["TASK", tasks],
    ] as const)
      for (const row of rows) {
        const p = row.projectId ? projectMap.get(row.projectId) : null;
        if (row.projectId && !p) continue; // Membership revoked between scoped reads: fail closed.
        const editable =
          m.role !== "GUEST" &&
          (p
            ? !p.archivedAt &&
              ["MANAGER", "CONTRIBUTOR"].includes(
                p.projectMemberRows[0]?.role ?? "",
              )
            : source === "TASK" ||
              ("ownerMemberId" in row &&
                (row.ownerMemberId === m.id ||
                  ["OWNER", "ADMIN"].includes(m.role))));
        const overrides = bySource.get(`${source}:${row.id}`) ?? [];
        const suppressed = new Set(
          overrides.map((e) => iso(e.originalStartAt)),
        );
        for (const occ of expand(row, q.from, q.to)) {
          if (!suppressed.has(occ.originalStartAt))
            items.push(this.dto(row, source, occ, editable));
        }
        // Include moved-IN overrides independent of the original occurrence's window.
        for (const e of overrides) {
          if (e.canceled) continue;
          const occ = {
            originalStartAt: iso(e.originalStartAt),
            startsAt: iso(e.startsAt!),
            endsAt: iso(e.endsAt!),
          };
          if (
            Date.parse(occ.startsAt) < Date.parse(q.to) &&
            Date.parse(occ.endsAt) > Date.parse(q.from)
          )
            items.push(this.dto(row, source, occ, editable, e));
        }
        if (items.length > ITEM_LIMIT) throw bounds();
      }
    // Stable, locale-independent keyset. Fingerprint also invalidates pagination after a mutation.
    items.sort((a, b) =>
      a.startsAt < b.startsAt
        ? -1
        : a.startsAt > b.startsAt
          ? 1
          : a.occurrenceId < b.occurrenceId
            ? -1
            : 1,
    );
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          org,
          member: m.id,
          from: q.from,
          to: q.to,
          timeZone: q.timeZone,
          projectId: q.projectId,
          items: items.map((i) => [i.occurrenceId, i.version, i.editable]),
        }),
      )
      .digest("hex");
    let offset = 0;
    if (q.cursor) {
      try {
        const c = z
          .strictObject({ fingerprint: z.string(), after: z.string() })
          .parse(JSON.parse(Buffer.from(q.cursor, "base64url").toString()));
        if (c.fingerprint !== fingerprint) throw new Error();
        offset = items.findIndex((i) => i.occurrenceId === c.after) + 1;
        if (!offset) throw new Error();
      } catch {
        throw new BadRequestException(
          "Недействительный курсор; обновите календарь",
        );
      }
    }
    const data = items.slice(offset, offset + q.limit),
      hasMore = offset + q.limit < items.length;
    return {
      data: data.map((i) => ({
        ...i,
        workspaceId:
          i.workspaceId ??
          (i.projectId
            ? (projectMap.get(i.projectId)?.workspaceId ?? null)
            : null),
      })),
      pageInfo: {
        hasMore,
        nextCursor: hasMore
          ? Buffer.from(
              JSON.stringify({ fingerprint, after: data.at(-1)!.occurrenceId }),
            ).toString("base64url")
          : null,
      },
    };
  }
  private async find(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    source: "EVENT" | "TASK",
    id: string,
  ): Promise<Source> {
    const row =
      source === "EVENT"
        ? await tx.calendarEvent.findFirst({
            where: { id, organizationId: org, deletedAt: null },
            include: { recurrenceRule: true },
          })
        : await tx.task.findFirst({
            where: { id, organizationId: org, deletedAt: null },
            include: { recurrenceRule: true },
          });
    if (!row) throw missing();
    if (row.projectId) await accessProject(tx, org, m, row.projectId);
    if ("workspaceId" in row) await this.workspace(tx, org, m, row.workspaceId);
    return row;
  }
  async mutate(
    tx: Tx,
    org: string,
    m: AuthorizedMembership,
    source: "EVENT" | "TASK",
    id: string,
    data: Update | Delete,
    deleting: boolean,
  ) {
    requireTaskWriter(m);
    const update = data as Update;
    if (
      source === "TASK" &&
      (update.endsAt !== undefined || update.allDay !== undefined)
    )
      throw new BadRequestException("У дедлайна нет endsAt/allDay");
    if (source === "EVENT" && update.status !== undefined)
      throw new BadRequestException("У события нет статуса задачи");
    if (source === "TASK" && deleting && data.scope === "SERIES")
      throw new BadRequestException("Удаляйте задачу через основной API задач");
    const initial = await this.find(tx, org, m, source, id);
    if (initial.projectId)
      await accessProject(tx, org, m, initial.projectId, true);
    else if ("workspaceId" in initial)
      await this.workspace(tx, org, m, initial.workspaceId, true);
    if (source === "EVENT")
      await tx.$queryRaw`SELECT id FROM "CalendarEvent" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
    else
      await tx.$queryRaw`SELECT id FROM "Task" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
    const row = await this.find(tx, org, m, source, id);
    if (row.projectId !== initial.projectId || row.version !== data.version)
      throw new ConflictException("Запись изменилась; обновите календарь");
    if (source === "EVENT" && !row.projectId)
      requireTaskOwner(m, (row as CalendarEvent).ownerMemberId);
    if (data.scope === "OCCURRENCE") {
      if (
        !row.recurrenceRuleId ||
        !start(row) ||
        ("status" in row && row.status === "CANCELED")
      )
        throw new BadRequestException("У источника нет активных повторений");
      const original = new Date(data.occurrenceStartAt!);
      const canonical = iso(original);
      const member = expand(
        row,
        canonical,
        iso(new Date(original.getTime() + 1)),
      ).find((o) => o.originalStartAt === canonical);
      if (!member)
        throw new BadRequestException("Дата не принадлежит правилу повторений");
      const existing = await tx.calendarException.findFirst({
        where: {
          organizationId: org,
          ...(source === "EVENT" ? { eventId: id } : { taskId: id }),
          originalStartAt: original,
        },
      });
      const startsAt =
        update.startsAt ??
        (existing?.startsAt ? iso(existing.startsAt) : canonical);
      let endsAt =
        source === "TASK"
          ? iso(new Date(Date.parse(startsAt) + 1))
          : (update.endsAt ??
            (update.startsAt
              ? iso(
                  new Date(
                    Date.parse(startsAt) +
                      (existing?.endsAt && existing?.startsAt
                        ? existing.endsAt.getTime() -
                          existing.startsAt.getTime()
                        : end(row).getTime() - start(row).getTime()),
                  ),
                )
              : existing?.endsAt
                ? iso(existing.endsAt)
                : member.endsAt));
      const allDay =
        update.allDay ??
        existing?.allDay ??
        ("allDay" in row ? row.allDay : false);
      if (allDay && update.startsAt && !update.endsAt)
        endsAt = shiftedDayEnd(
          existing?.startsAt ? iso(existing.startsAt) : canonical,
          existing?.endsAt ? iso(existing.endsAt) : member.endsAt,
          startsAt,
          zone(row),
        );
      if (source === "EVENT")
        validateEvent(startsAt, endsAt, zone(row), allDay);
      const fields = {
        canceled:
          deleting ||
          (update.status !== undefined
            ? update.status === "CANCELED"
            : (existing?.canceled ?? false)),
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
        title: update.title ?? existing?.title ?? null,
        description: update.description ?? existing?.description ?? null,
        allDay,
        status: update.status ?? existing?.status ?? null,
      };
      if (existing)
        await tx.calendarException.update({
          where: { id: existing.id },
          data: fields,
        });
      else
        await tx.calendarException.create({
          data: {
            organizationId: org,
            eventId: source === "EVENT" ? id : null,
            taskId: source === "TASK" ? id : null,
            originalStartAt: original,
            ...fields,
          },
        });
      if (source === "EVENT")
        await tx.calendarEvent.update({
          where: { id },
          data: { version: { increment: 1 } },
        });
      else
        await tx.task.update({
          where: { id },
          data: { version: { increment: 1 } },
        });
    } else {
      if (data.occurrenceStartAt !== undefined)
        throw new BadRequestException("Дата вхождения недопустима для серии");
      const scheduleChanged =
        deleting ||
        (update.startsAt !== undefined &&
          (!start(row) ||
            Date.parse(update.startsAt) !== start(row).getTime())) ||
        (update.endsAt !== undefined &&
          Date.parse(update.endsAt) !== end(row).getTime()) ||
        (update.timeZone !== undefined && update.timeZone !== zone(row)) ||
        (update.allDay !== undefined &&
          "allDay" in row &&
          update.allDay !== row.allDay) ||
        (update.recurrence !== undefined &&
          !sameRule(update.recurrence, rule(row)));
      if (scheduleChanged)
        await tx.calendarException.deleteMany({
          where: {
            organizationId: org,
            ...(source === "EVENT" ? { eventId: id } : { taskId: id }),
          },
        });
      const timeZone = update.timeZone ?? zone(row);
      const effectiveRule =
        update.recurrence !== undefined ? update.recurrence : rule(row);
      validateRule(
        effectiveRule,
        update.startsAt ?? (start(row) ? iso(start(row)) : undefined),
      );
      let recurrenceRuleId = row.recurrenceRuleId;
      if (
        !sameRule(effectiveRule, rule(row)) ||
        (timeZone !== zone(row) && effectiveRule)
      )
        recurrenceRuleId = await this.recurrence(
          tx,
          org,
          effectiveRule,
          timeZone,
        );
      if (source === "EVENT") {
        const event = row as CalendarEvent;
        const startsAt = update.startsAt ?? iso(event.startsAt),
          endsAt = update.endsAt ?? iso(event.endsAt);
        validateEvent(
          startsAt,
          endsAt,
          timeZone,
          update.allDay ?? event.allDay,
        );
        await tx.calendarEvent.update({
          where: { id },
          data: {
            title: update.title,
            description: update.description,
            startsAt: new Date(startsAt),
            endsAt: new Date(endsAt),
            timeZone,
            allDay: update.allDay,
            recurrenceRuleId,
            version: { increment: 1 },
            ...(deleting ? { deletedAt: new Date() } : {}),
          },
        });
      } else {
        const task = row as Task;
        if (!update.startsAt && !task.dueAt)
          throw new BadRequestException("Сначала задайте дедлайн");
        let columnId: string | undefined;
        if (row.projectId && update.status) {
          const column = await tx.projectColumn.findFirst({
            where: {
              organizationId: org,
              projectId: row.projectId,
              status: update.status,
            },
            orderBy: [{ position: "asc" }, { id: "asc" }],
          });
          if (!column)
            throw new BadRequestException("Нет колонки для этого статуса");
          columnId = column.id;
        }
        await tx.task.update({
          where: { id },
          data: {
            title: update.title,
            description: update.description,
            dueAt: update.startsAt ? new Date(update.startsAt) : undefined,
            calendarTimeZone: timeZone,
            recurrenceRuleId,
            status: update.status,
            columnId,
            ...(update.status
              ? { completedAt: update.status === "DONE" ? new Date() : null }
              : {}),
            version: { increment: 1 },
          },
        });
      }
    }
    await this.audit(
      tx,
      org,
      m,
      source,
      id,
      row.version + 1,
      `calendar.${source.toLowerCase()}.${deleting ? "delete" : "update"}.${data.scope.toLowerCase()}`,
    );
    await this.projectChanged(tx, org, m, row.projectId);
    return { ok: true };
  }
}
