import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Prisma, ScheduledReminder } from "@prisma/client";
import { formatReminderTime, notificationChannels, reminderFireAt } from "@taskflow/shared";
import { TenantDatabaseService } from "../../database/tenant-database.service";
import { CalendarService } from "../calendar/calendar.service";
import { notifyMember, recipientPreferences } from "../notifications/notify";
import { errorCode, log } from "./delivery-support";
type Tx = Prisma.TransactionClient;
type Desired = {
  key: string;
  recipientId: string;
  sourceType: "TASK" | "EVENT";
  sourceId: string;
  originalStartAt: Date;
  occurrenceStartsAt: Date;
  allDay: boolean;
  fireAt: Date;
  leadMinutes: number;
  title: string;
  link: string;
  taskId: string | null;
};
const keyOf = (r: Pick<ScheduledReminder, "recipientId" | "sourceType" | "sourceId" | "originalStartAt">) =>
  `${r.recipientId}|${r.sourceType}|${r.sourceId}|${r.originalStartAt.toISOString()}`;

/**
 * PHASE8 reminder scheduler for task deadlines and calendar events (including recurring series and
 * per-occurrence exceptions). Planning REUSES CalendarService.list AS THE RECIPIENT, so reminders only
 * ever exist for occurrences that member can currently see (project/workspace ACL, exceptions,
 * cancellations). Per organization, under a transaction advisory lock (safe with N replicas):
 *   plan (upsert/cancel ScheduledReminder) → fire due reminders (Notification with dedupeKey).
 * Time zone: timed items fire at start − lead (absolute); all-day items at 09:00 in the
 * recipient's zone (see reminderFireAt). A full sweep runs every REMINDER_TICK_MS; task/calendar
 * outbox events request an immediate replan of their organization.
 */
@Injectable()
export class ReminderScheduler {
  private readonly dirty = new Set<string>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private dirtyTimer: NodeJS.Timeout | null = null;
  private busy = false;
  lastSweepAt: Date | null = null;
  lastError: string | null = null;
  readonly stats = { planned: 0, canceled: 0, fired: 0 };
  constructor(
    private readonly tenant: TenantDatabaseService,
    private readonly config: ConfigService,
    private readonly calendar: CalendarService,
  ) {}
  request(organizationId: string) {
    this.dirty.add(organizationId);
  }
  start() {
    const tick = this.config.getOrThrow<number>("REMINDER_TICK_MS");
    void this.sweep();
    this.sweepTimer = setInterval(() => void this.sweep(), tick);
    this.dirtyTimer = setInterval(() => void this.drain(), Math.min(1000, tick));
  }
  async stop() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    if (this.dirtyTimer) clearInterval(this.dirtyTimer);
    while (this.busy) await new Promise((r) => setTimeout(r, 50));
  }
  private async exclusive(work: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    try {
      await work();
    } finally {
      this.busy = false;
    }
  }
  async drain() {
    if (!this.dirty.size) return;
    await this.exclusive(async () => {
      const orgs = [...this.dirty];
      this.dirty.clear();
      for (const org of orgs) await this.safePlan(org);
    });
  }
  async sweep() {
    await this.exclusive(async () => {
      try {
        const orgs = await this.tenant.withWorkerScope("reminder-scheduler", (tx) =>
          tx.organization.findMany({ where: { deletedAt: null }, select: { id: true }, orderBy: { id: "asc" }, take: 10000 }),
        );
        for (const { id } of orgs) await this.safePlan(id);
        this.lastSweepAt = new Date();
        this.lastError = null;
      } catch (e) {
        this.lastError = errorCode(e);
        log("warn", "reminders.sweep_failed", { code: this.lastError });
      }
    });
  }
  private async safePlan(org: string) {
    try {
      const r = await this.planOrganization(org);
      if (r.scheduled || r.canceled || r.fired) log("info", "reminders.planned", { organizationId: org, ...r });
    } catch (e) {
      log("warn", "reminders.plan_failed", { organizationId: org, code: errorCode(e) });
    }
  }

  /** Plan + fire for one tenant. Idempotent: running it twice changes nothing the second time. */
  async planOrganization(org: string, now = new Date()) {
    const to = new Date(now.getTime() + this.config.getOrThrow<number>("REMINDER_HORIZON_HOURS") * 3_600_000);
    return this.tenant.withWorkerTenant(
      org,
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('taskflow:reminders:' || ${org}))::text`;
        const desired = await this.desired(tx, org, now, to);
        const existing = await tx.scheduledReminder.findMany({
          where: { organizationId: org, occurrenceStartsAt: { gt: now } },
          take: 20000,
        });
        const byKey = new Map(existing.map((r) => [keyOf(r), r]));
        let scheduled = 0,
          canceled = 0,
          fired = 0;
        const due: { id: string; d: Desired }[] = [];
        for (const d of desired.values()) {
          const ex = byKey.get(d.key);
          const fields = {
            occurrenceStartsAt: d.occurrenceStartsAt,
            fireAt: d.fireAt,
            leadMinutes: d.leadMinutes,
            allDay: d.allDay,
          };
          let row: ScheduledReminder | undefined = ex;
          if (!ex) {
            row = await tx.scheduledReminder.create({
              data: {
                organizationId: org,
                recipientId: d.recipientId,
                sourceType: d.sourceType,
                sourceId: d.sourceId,
                originalStartAt: d.originalStartAt,
                ...fields,
              },
            });
            scheduled++;
          } else {
            const moved = ex.occurrenceStartsAt.getTime() !== d.occurrenceStartsAt.getTime();
            const changed = moved || ex.fireAt.getTime() !== d.fireAt.getTime() || ex.leadMinutes !== d.leadMinutes;
            if (
              (ex.status === "SCHEDULED" && changed) ||
              (ex.status === "SENT" && moved) ||
              ex.status === "CANCELED" ||
              (ex.status === "SKIPPED" && ex.reason !== "EXPIRED")
            ) {
              row = await tx.scheduledReminder.update({
                where: { id: ex.id },
                data: { ...fields, status: "SCHEDULED", reason: null, canceledAt: null, sentAt: null, notificationId: null },
              });
              scheduled++;
            }
          }
          if (row && row.status === "SCHEDULED" && row.fireAt <= now) due.push({ id: row.id, d });
        }
        // Source deleted/completed/moved away, recipient lost access or turned reminders off.
        const stale = existing.filter((r) => r.status === "SCHEDULED" && !desired.has(keyOf(r))).map((r) => r.id);
        if (stale.length) {
          canceled = (
            await tx.scheduledReminder.updateMany({
              where: { organizationId: org, id: { in: stale }, status: "SCHEDULED" },
              data: { status: "CANCELED", reason: "SOURCE_CHANGED", canceledAt: now },
            })
          ).count;
        }
        // Occurrence already started without firing (worker was down): skip, never spam late.
        await tx.scheduledReminder.updateMany({
          where: { organizationId: org, status: "SCHEDULED", occurrenceStartsAt: { lte: now } },
          data: { status: "SKIPPED", reason: "EXPIRED" },
        });
        for (const { id, d } of due) {
          const notificationId = await notifyMember(tx, {
            organizationId: org,
            recipientMemberId: d.recipientId,
            kind: "REMINDER",
            title: d.title,
            taskId: d.taskId,
            dedupeKey: `reminder:${id}:${d.occurrenceStartsAt.getTime()}`,
            payload: { link: d.link, sourceType: d.sourceType, sourceId: d.sourceId, startsAt: d.occurrenceStartsAt.toISOString() },
          });
          await tx.scheduledReminder.update({
            where: { id },
            data: { status: "SENT", sentAt: now, notificationId },
          });
          fired++;
        }
        this.stats.planned += scheduled;
        this.stats.canceled += canceled;
        this.stats.fired += fired;
        return { scheduled, canceled, fired };
      },
      { timeout: 60000 },
    );
  }

  private async desired(tx: Tx, org: string, now: Date, to: Date) {
    const window = { startsAt: { lt: to }, endsAt: { gt: now } };
    const [owners, tasks] = await Promise.all([
      tx.calendarEvent.findMany({
        where: {
          organizationId: org,
          deletedAt: null,
          OR: [window, { recurrenceRuleId: { not: null }, startsAt: { lt: to } }, { calendarExceptionRows: { some: { canceled: false, ...window } } }],
        },
        select: { ownerMemberId: true },
        distinct: ["ownerMemberId"],
        take: 2000,
      }),
      tx.task.findMany({
        where: {
          organizationId: org,
          deletedAt: null,
          dueAt: { not: null },
          status: { notIn: ["DONE", "CANCELED"] },
          OR: [
            { dueAt: { gte: now, lt: to } },
            { recurrenceRuleId: { not: null }, dueAt: { lt: to } },
            { calendarExceptionRows: { some: { canceled: false, ...window } } },
          ],
        },
        select: { assigneeId: true, createdById: true },
        take: 5000,
      }),
    ]);
    const recipients = new Set<string>([
      ...owners.map((o) => o.ownerMemberId),
      ...tasks.map((t) => t.assigneeId ?? t.createdById),
    ]);
    const desired = new Map<string, Desired>();
    for (const memberId of recipients) {
      const r = await recipientPreferences(tx, org, memberId);
      if (!r || !r.preferences.reminders.enabled) continue;
      const ch = notificationChannels(r.preferences, "REMINDER");
      if (!ch.inApp && !ch.email) continue;
      const m = { id: r.member.id, role: r.member.role };
      const items = [];
      let cursor: string | undefined;
      try {
        for (let pages = 0; pages < 25; pages++) {
          const res = await this.calendar.list(tx, org, m, {
            from: now.toISOString(),
            to: to.toISOString(),
            timeZone: r.preferences.timeZone,
            limit: 200,
            ...(cursor ? { cursor } : {}),
          });
          items.push(...res.data);
          if (!res.pageInfo.hasMore || !res.pageInfo.nextCursor) break;
          cursor = res.pageInfo.nextCursor;
        }
      } catch (e) {
        log("warn", "reminders.recipient_skipped", { organizationId: org, code: errorCode(e) });
        continue;
      }
      const eventIds = [...new Set(items.filter((i) => i.source === "EVENT").map((i) => i.id))];
      const taskIds = [...new Set(items.filter((i) => i.source === "TASK").map((i) => i.id))];
      const [ownEvents, ownTasks] = await Promise.all([
        eventIds.length
          ? tx.calendarEvent.findMany({ where: { organizationId: org, id: { in: eventIds }, ownerMemberId: m.id }, select: { id: true } })
          : [],
        taskIds.length
          ? tx.task.findMany({
              where: {
                organizationId: org,
                id: { in: taskIds },
                OR: [{ assigneeId: m.id }, { assigneeId: null, createdById: m.id }],
              },
              select: { id: true },
            })
          : [],
      ]);
      const mine = new Set([...ownEvents.map((e) => "EVENT:" + e.id), ...ownTasks.map((t) => "TASK:" + t.id)]);
      for (const item of items) {
        if (!mine.has(item.source + ":" + item.id)) continue;
        if (item.source === "TASK" && (item.status === "DONE" || item.status === "CANCELED")) continue;
        const start = new Date(item.startsAt);
        if (start <= now) continue;
        const lead = item.source === "TASK" ? r.preferences.reminders.taskLeadMinutes : r.preferences.reminders.eventLeadMinutes;
        const fireAt = new Date(
          reminderFireAt({
            startsAt: item.startsAt,
            allDay: item.allDay,
            itemTimeZone: item.timeZone,
            recipientTimeZone: r.preferences.timeZone,
            leadMinutes: lead,
          }),
        );
        const when = formatReminderTime(item.startsAt, item.allDay ? item.timeZone : r.preferences.timeZone, item.allDay);
        const d: Desired = {
          key: "",
          recipientId: m.id,
          sourceType: item.source,
          sourceId: item.id,
          originalStartAt: new Date(item.originalStartAt),
          occurrenceStartsAt: start,
          allDay: item.allDay,
          fireAt,
          leadMinutes: lead,
          title:
            item.source === "TASK"
              ? `Дедлайн задачи «${item.title}» — ${when}`
              : item.allDay
                ? `Событие «${item.title}» — ${when}`
                : `Скоро событие «${item.title}» — ${when}`,
          link: item.source === "EVENT" ? "/calendar" : item.projectId ? `/projects/${item.projectId}` : "/tasks",
          taskId: item.source === "TASK" ? item.id : null,
        };
        d.key = keyOf(d);
        desired.set(d.key, d);
      }
    }
    return desired;
  }
}
