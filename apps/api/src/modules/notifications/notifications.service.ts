import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import {
  notificationListQuerySchema,
  notificationPreferencesSchema,
  notificationReadAllSchema,
  resolveNotificationPreferences,
  safeNotificationLink,
  mandatoryInAppKinds,
  type NotificationItem,
  type NotificationKindName,
} from "@taskflow/shared";
import { z } from "zod";
import { TenantDatabaseService, type AuthorizedMembership } from "../../database/tenant-database.service";
import { parseInput } from "../organizations/team-http";
import { fingerprint, page, readCursor } from "../organizations/team-shared";
type Tx = Prisma.TransactionClient;
type Row = {
  id: string;
  kind: string;
  title: string;
  payload: Prisma.JsonValue;
  readAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
};
export function notificationDto(r: Row): NotificationItem {
  const payload = (r.payload ?? {}) as Record<string, unknown>;
  return {
    id: r.id,
    kind: r.kind as NotificationKindName,
    title: r.title,
    link: safeNotificationLink(payload.link),
    readAt: r.readAt?.toISOString() ?? null,
    archivedAt: r.archivedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}
const select = { id: true, kind: true, title: true, payload: true, readAt: true, archivedAt: true, createdAt: true } as const;
const UNREAD_CAP = 100;

/**
 * PHASE8 notification center. Every query is scoped to the CALLER's own membership (recipientId =
 * verified membership id) inside the RLS tenant context — another member's/tenant's notification id
 * is indistinguishable from a missing one (404), so ids cannot be probed.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly tenant: TenantDatabaseService) {}
  run<T>(userId: string, organizationId: string, work: (tx: Tx, m: AuthorizedMembership) => Promise<T>) {
    return this.tenant.withOrganization({ userId, organizationId }, work);
  }
  private own(org: string, m: AuthorizedMembership): Prisma.NotificationWhereInput {
    return { organizationId: org, recipientId: m.id, inApp: true };
  }
  async unreadCount(tx: Tx, org: string, m: AuthorizedMembership) {
    const rows = await tx.notification.findMany({
      where: { ...this.own(org, m), readAt: null, archivedAt: null },
      select: { id: true },
      take: UNREAD_CAP,
    });
    return { unread: rows.length, capped: rows.length >= UNREAD_CAP };
  }
  async list(tx: Tx, org: string, m: AuthorizedMembership, query: unknown) {
    const q = parseInput(notificationListQuerySchema, query);
    const fp = fingerprint({ org, member: m.id, filter: q.filter });
    const c = readCursor(q.cursor, fp, { id: z.uuid(), at: z.iso.datetime() });
    const where: Prisma.NotificationWhereInput = {
      ...this.own(org, m),
      ...(q.filter === "unread" ? { readAt: null, archivedAt: null } : {}),
      ...(q.filter === "all" ? { archivedAt: null } : {}),
      ...(q.filter === "archived" ? { archivedAt: { not: null } } : {}),
      ...(c
        ? { OR: [{ createdAt: { lt: new Date(c.at) } }, { createdAt: new Date(c.at), id: { lt: c.id } }] }
        : {}),
    };
    const rows = await tx.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: q.limit + 1,
      select,
    });
    const result = page(rows, q.limit, fp, (r) => ({ id: r.id, at: r.createdAt.toISOString() }));
    return {
      ...result,
      data: result.data.map(notificationDto),
      ...(await this.unreadCount(tx, org, m)),
    };
  }
  async mark(tx: Tx, org: string, m: AuthorizedMembership, id: string, op: "read" | "unread" | "archive" | "restore") {
    parseInput(z.uuid(), id);
    const now = new Date();
    const data: Prisma.NotificationUpdateManyMutationInput =
      op === "read"
        ? { readAt: now }
        : op === "unread"
          ? { readAt: null }
          : op === "archive"
            ? { archivedAt: now }
            : { archivedAt: null };
    const where: Prisma.NotificationWhereInput = {
      ...this.own(org, m),
      id,
      // Idempotent transitions keep the original timestamp (read twice → first readAt stays).
      ...(op === "read" ? { readAt: null } : op === "archive" ? { archivedAt: null } : {}),
    };
    const changed = await tx.notification.updateMany({ where, data });
    if (op === "archive" && changed.count)
      await tx.notification.updateMany({ where: { ...this.own(org, m), id, readAt: null }, data: { readAt: now } });
    const row = await tx.notification.findFirst({ where: { ...this.own(org, m), id }, select });
    if (!row) throw new NotFoundException("Уведомление не найдено");
    return { notification: notificationDto(row), ...(await this.unreadCount(tx, org, m)) };
  }
  /** Marks only what the user has seen: rows created up to `before` (default now). */
  async readAll(tx: Tx, org: string, m: AuthorizedMembership, body: unknown) {
    const input = parseInput(notificationReadAllSchema, body);
    const before = input.before ? new Date(input.before) : new Date();
    const r = await tx.notification.updateMany({
      where: { ...this.own(org, m), readAt: null, archivedAt: null, createdAt: { lte: before } },
      data: { readAt: new Date() },
    });
    return { updated: r.count, ...(await this.unreadCount(tx, org, m)) };
  }

  // ---------- User-level preferences (UserSettings, reused; not tenant data) ----------
  async preferences(userId: string) {
    return this.tenant.withUserDirectory(userId, async (tx) =>
      resolveNotificationPreferences(await tx.userSettings.findUnique({ where: { userId } })),
    );
  }
  async updatePreferences(userId: string, body: unknown) {
    const input = parseInput(notificationPreferencesSchema, body);
    for (const kind of mandatoryInAppKinds) input.categories[kind].inApp = true;
    return this.tenant.withUserDirectory(userId, async (tx) => {
      const existing = await tx.userSettings.findUnique({ where: { userId } });
      const base =
        existing && typeof existing.preferences === "object" && existing.preferences && !Array.isArray(existing.preferences)
          ? (existing.preferences as Prisma.JsonObject)
          : {};
      const stored = { categories: input.categories, reminders: input.reminders, quietHours: input.quietHours };
      const data = {
        timeZone: input.timeZone,
        emailNotifications: input.emailEnabled,
        inAppNotifications: input.inAppEnabled,
        preferences: { ...base, notifications: stored } as Prisma.InputJsonValue,
      };
      const saved = await tx.userSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data });
      await tx.authAudit.create({
        data: { action: "notification.preferences_updated", userId, requestId: randomUUID() },
      });
      return resolveNotificationPreferences(saved);
    });
  }
}
