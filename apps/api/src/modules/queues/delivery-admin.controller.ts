import { All, Controller, ForbiddenException, NotFoundException, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { TenantDatabaseService } from "../../database/tenant-database.service";
import { recordTeamChange } from "../audit/audit";
import { hasOrganizationPermission } from "../organizations/permissions";
import { TeamHttp, parseInput } from "../organizations/team-http";

/**
 * PHASE8 delivery health for organization OWNER/ADMIN: queue counts and dead letters of THIS tenant
 * only (content-free: event type, attempts, error code, timestamps), plus an audited manual retry.
 */
@Controller()
export class DeliveryAdminController {
  constructor(
    private readonly http: TeamHttp,
    private readonly tenant: TenantDatabaseService,
  ) {}
  @All(["organizations/:organizationId/delivery", "organizations/:organizationId/delivery/{*path}"])
  delivery(@Req() req: Request, @Res() res: Response) {
    return this.http.handle(req, res, "delivery", async ({ principal, limiter }) => {
      const [, org, , id, action, ...rest] = req.path.split("/").filter(Boolean);
      if (rest.length) throw new NotFoundException();
      parseInput(z.uuid(), org);
      const user = principal.user.id;
      if (req.method === "GET" && !id)
        return {
          body: await this.tenant.withOrganization({ userId: user, organizationId: org! }, async (tx, m) => {
            if (!hasOrganizationPermission(m.role, "audit.read"))
              throw new ForbiddenException("Недостаточно прав для просмотра доставки");
            const since = new Date(Date.now() - 86_400_000);
            const base = { organizationId: org! };
            const [pending, retrying, dead, published, sent, failed, skipped, scheduled, deadLetters] = await Promise.all([
              tx.outboxEvent.count({ where: { ...base, publishedAt: null, deadLetteredAt: null } }),
              tx.outboxEvent.count({ where: { ...base, publishedAt: null, deadLetteredAt: null, attempts: { gt: 0 }, lastErrorCode: { not: null } } }),
              tx.outboxEvent.count({ where: { ...base, publishedAt: null, deadLetteredAt: { not: null } } }),
              tx.outboxEvent.count({ where: { ...base, publishedAt: { gte: since } } }),
              tx.notificationDelivery.count({ where: { ...base, status: "SENT", updatedAt: { gte: since } } }),
              tx.notificationDelivery.count({ where: { ...base, status: "FAILED", updatedAt: { gte: since } } }),
              tx.notificationDelivery.count({ where: { ...base, status: "SKIPPED", updatedAt: { gte: since } } }),
              tx.scheduledReminder.count({ where: { ...base, status: "SCHEDULED" } }),
              tx.outboxEvent.findMany({
                where: { ...base, publishedAt: null, deadLetteredAt: { not: null } },
                orderBy: [{ deadLetteredAt: "desc" }, { id: "desc" }],
                take: 20,
                select: { id: true, eventType: true, attempts: true, lastErrorCode: true, createdAt: true, deadLetteredAt: true },
              }),
            ]);
            return {
              queue: { pending, retrying, deadLettered: dead, published24h: published },
              email24h: { sent, failed, skipped },
              reminders: { scheduled },
              deadLetters,
              canRetry: hasOrganizationPermission(m.role, "organization.manage"),
            };
          }),
        };
      if (req.method === "POST" && id && action === "retry") {
        parseInput(z.uuid(), id);
        await limiter.hit("delivery-retry", user, 30, 3600);
        return {
          status: 200,
          body: await this.tenant.withOrganization({ userId: user, organizationId: org! }, async (tx, m) => {
            if (!hasOrganizationPermission(m.role, "organization.manage"))
              throw new ForbiddenException("Недостаточно прав для повторной доставки");
            const r = await tx.outboxEvent.updateMany({
              where: { organizationId: org!, id, publishedAt: null, deadLetteredAt: { not: null } },
              data: { deadLetteredAt: null, attempts: 0, availableAt: new Date(), lockedUntil: null, lockToken: null, lastErrorCode: null },
            });
            if (!r.count) throw new NotFoundException("Событие не найдено в очереди ошибок");
            await recordTeamChange(tx, {
              organizationId: org!,
              actorMemberId: m.id,
              action: "outbox.retried",
              resourceType: "OutboxEvent",
              resourceId: id,
            });
            return { id, requeued: true };
          }),
        };
      }
      throw new NotFoundException();
    });
  }
}
