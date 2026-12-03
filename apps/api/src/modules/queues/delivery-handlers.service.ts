import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { notificationChannels, quietHoursEnd, type NotificationKindName } from "@taskflow/shared";
import { TenantDatabaseService } from "../../database/tenant-database.service";
import { deliverMail } from "../auth/auth.mail";
import { digest, secret } from "../auth/auth.security";
import { InvitationMailer, renderInvitation, renderRevocation } from "../organizations/invitation.mail";
import { recipientPreferences } from "../notifications/notify";
import { renderNotificationEmail } from "../notifications/notification.mail";
import { RealtimeService } from "../realtime/realtime.service";
import { DeliveryError, RedisCounter, errorCode, ledger } from "./delivery-support";
import { ReminderScheduler } from "./reminder-scheduler.service";

export type OutboxJob = {
  id: string;
  organizationId: string;
  eventType: string;
  resourceId: string;
  resourceVersion: number;
  attempts: number;
};
export type HandlerResult = { outcome: string; deferUntil?: Date };
const planTriggers = /^(task\.|project\.task\.|calendar\.|project\.calendar\.)/;
const membershipEvents = new Set(["member.role_changed", "member.deactivated", "member.reactivated", "member.removed", "member.left"]);

/**
 * PHASE8 outbox event handlers. Every handler is IDEMPOTENT (safe under at-least-once dispatch):
 * state fences (invitation status + deliveryVersion), the NotificationDelivery ledger UNIQUE key and
 * Notification.dedupeKey make replays no-ops. External calls happen OUTSIDE database transactions.
 */
@Injectable()
export class DeliveryHandlers {
  private readonly counter: RedisCounter;
  constructor(
    private readonly tenant: TenantDatabaseService,
    private readonly config: ConfigService,
    private readonly mailer: InvitationMailer,
    private readonly realtime: RealtimeService,
    private readonly scheduler: ReminderScheduler,
  ) {
    this.counter = new RedisCounter(config);
  }
  redisCounter() {
    return this.counter;
  }
  async handle(job: OutboxJob): Promise<HandlerResult> {
    if (job.eventType === "invitation.created" || job.eventType === "invitation.resent") return this.invitation(job);
    if (job.eventType === "invitation.revoked") return this.revocation(job);
    if (job.eventType === "notification.created") return this.notification(job);
    if (membershipEvents.has(job.eventType)) return this.membership(job);
    if (planTriggers.test(job.eventType)) {
      this.scheduler.request(job.organizationId);
      return { outcome: "reminders-replan-requested" };
    }
    return { outcome: "no-handler" };
  }
  /** Final failure: surface it on the domain row (admin can resend / retry the dead letter). */
  async onDeadLetter(job: OutboxJob, code: string) {
    if (job.eventType !== "invitation.created" && job.eventType !== "invitation.resent") return;
    await this.tenant.withWorkerTenant(job.organizationId, (tx) =>
      tx.organizationInvitation.updateMany({
        where: {
          organizationId: job.organizationId,
          id: job.resourceId,
          deliveryVersion: job.resourceVersion,
          deliveryStatus: { not: "SENT" },
        },
        data: { deliveryStatus: "FAILED" },
      }),
    );
    void code;
  }

  private async send(organizationId: string, deliveryId: string, mail: Parameters<typeof deliverMail>[1]) {
    try {
      await deliverMail(this.config, mail);
    } catch (e) {
      const code = errorCode(e);
      await this.tenant.withWorkerTenant(organizationId, (tx) =>
        tx.notificationDelivery.update({
          where: { id: deliveryId },
          data: { status: "FAILED", attempts: { increment: 1 }, lastErrorCode: code },
        }),
      );
      throw new DeliveryError(code);
    }
  }

  private async invitation(job: OutboxJob): Promise<HandlerResult> {
    const resend = job.eventType === "invitation.resent";
    const prepared = await this.tenant.withWorkerTenant(job.organizationId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "OrganizationInvitation" WHERE id=${job.resourceId}::uuid
        AND "organizationId"=${job.organizationId}::uuid FOR UPDATE`;
      const i = await tx.organizationInvitation.findFirst({
        where: { id: job.resourceId, organizationId: job.organizationId },
        include: {
          organization: { select: { name: true, deletedAt: true } },
          invitedBy: { select: { user: { select: { displayName: true } } } },
        },
      });
      if (!i || i.organization.deletedAt) return { skip: "invitation-missing" } as const;
      if (i.deliveryVersion !== job.resourceVersion) return { skip: "superseded" } as const;
      if (i.deliveryStatus === "SENT") return { skip: "already-sent" } as const;
      if (i.status !== "PENDING" || i.expiresAt <= new Date()) return { skip: "not-pending" } as const;
      const delivery = await ledger(tx, {
        organizationId: job.organizationId,
        key: `invitation:${i.id}:v${i.deliveryVersion}`,
        purpose: resend ? "invitation-resend" : "invitation",
        invitationId: i.id,
      });
      if (delivery.status === "SENT") return { skip: "already-sent" } as const;
      // The ONLY place a usable invitation token is created: hash stored, raw token only in the mail.
      const token = secret();
      await tx.organizationInvitation.update({ where: { id: i.id }, data: { tokenHash: digest(token) } });
      return {
        delivery: delivery.id,
        mail: renderInvitation(
          resend ? "invitation-resend" : "invitation",
          {
            to: i.email,
            organizationName: i.organization.name,
            inviterName: i.invitedBy.user.displayName,
            role: i.role,
            expiresAt: i.expiresAt,
          },
          this.mailer.link(job.organizationId, token),
        ),
        version: i.deliveryVersion,
        id: i.id,
      };
    });
    if ("skip" in prepared) return { outcome: prepared.skip! };
    await this.send(job.organizationId, prepared.delivery, prepared.mail);
    await this.tenant.withWorkerTenant(job.organizationId, async (tx) => {
      await tx.notificationDelivery.update({
        where: { id: prepared.delivery },
        data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 }, lastErrorCode: null },
      });
      await tx.organizationInvitation.updateMany({
        where: { id: prepared.id, organizationId: job.organizationId, deliveryVersion: prepared.version },
        data: { deliveryStatus: "SENT", lastSentAt: new Date(), sendCount: { increment: 1 } },
      });
    });
    return { outcome: "invitation-sent" };
  }

  private async revocation(job: OutboxJob): Promise<HandlerResult> {
    const prepared = await this.tenant.withWorkerTenant(job.organizationId, async (tx) => {
      const i = await tx.organizationInvitation.findFirst({
        where: { id: job.resourceId, organizationId: job.organizationId },
        include: { organization: { select: { name: true } } },
      });
      if (!i || i.status !== "REVOKED") return null;
      const delivery = await ledger(tx, {
        organizationId: job.organizationId,
        key: `invitation:${i.id}:revoked`,
        purpose: "invitation-revoked",
        invitationId: i.id,
      });
      if (delivery.status === "SENT") return null;
      return { delivery: delivery.id, mail: renderRevocation({ to: i.email, organizationName: i.organization.name }) };
    });
    if (!prepared) return { outcome: "skipped" };
    await this.send(job.organizationId, prepared.delivery, prepared.mail);
    await this.tenant.withWorkerTenant(job.organizationId, (tx) =>
      tx.notificationDelivery.update({
        where: { id: prepared.delivery },
        data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 }, lastErrorCode: null },
      }),
    );
    return { outcome: "revocation-sent" };
  }

  private async membership(job: OutboxJob): Promise<HandlerResult> {
    const userId = await this.tenant.withWorkerTenant(job.organizationId, async (tx) =>
      (await tx.organizationMember.findFirst({
        where: { id: job.resourceId, organizationId: job.organizationId },
        select: { userId: true },
      }))?.userId,
    );
    if (userId)
      await this.realtime.publish(userId, {
        type: "membership.changed",
        organizationId: job.organizationId,
        occurredAt: new Date().toISOString(),
      });
    this.scheduler.request(job.organizationId);
    return { outcome: userId ? "membership-pushed" : "skipped" };
  }

  private async notification(job: OutboxJob): Promise<HandlerResult> {
    const ctx = await this.tenant.withWorkerTenant(job.organizationId, async (tx) => {
      const n = await tx.notification.findFirst({
        where: { id: job.resourceId, organizationId: job.organizationId },
        select: { id: true, kind: true, title: true, inApp: true, email: true, recipientId: true },
      });
      if (!n) return null;
      const recipient = await recipientPreferences(tx, job.organizationId, n.recipientId);
      const org = await tx.organization.findFirst({
        where: { id: job.organizationId },
        select: { name: true },
      });
      return { n, recipient, organizationName: org?.name ?? "" };
    });
    if (!ctx) return { outcome: "notification-missing" };
    const { n, recipient } = ctx;
    // Live push only on the first attempt (a deferral/retry must not re-announce).
    if (n.inApp && recipient && job.attempts === 1)
      await this.realtime.publish(recipient.member.userId, {
        type: "notification.created",
        organizationId: job.organizationId,
        notificationId: n.id,
        occurredAt: new Date().toISOString(),
      });
    if (!n.email) return { outcome: "in-app-only" };
    const key = `notification:${n.id}:email`;
    const skip = async (reason: string) => {
      await this.tenant.withWorkerTenant(job.organizationId, async (tx) => {
        const d = await ledger(tx, { organizationId: job.organizationId, key, purpose: "notification", notificationId: n.id });
        if (d.status !== "SENT")
          await tx.notificationDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastErrorCode: reason } });
      });
      return { outcome: "email-skipped:" + reason };
    };
    // Re-check at SEND time: membership, verified address, current preferences.
    if (!recipient || !recipient.member.user.emailVerifiedAt) return skip("RECIPIENT_UNAVAILABLE");
    if (!notificationChannels(recipient.preferences, n.kind as NotificationKindName).email) return skip("PREFERENCE_OFF");
    const quietEnd = quietHoursEnd(new Date().toISOString(), recipient.preferences.timeZone, recipient.preferences.quietHours);
    if (quietEnd) return { outcome: "deferred-quiet-hours", deferUntil: new Date(quietEnd) };
    const delivery = await this.tenant.withWorkerTenant(job.organizationId, (tx) =>
      ledger(tx, { organizationId: job.organizationId, key, purpose: "notification", notificationId: n.id }),
    );
    if (delivery.status === "SENT" || delivery.status === "SKIPPED") return { outcome: "email-already-" + delivery.status.toLowerCase() };
    const count = await this.counter.hit("email:" + recipient.member.userId, 3600);
    if (count === null) throw new DeliveryError("REDIS_UNAVAILABLE");
    if (count > this.config.getOrThrow<number>("NOTIFICATION_EMAIL_HOURLY_LIMIT")) return skip("RATE_LIMITED");
    await this.send(
      job.organizationId,
      delivery.id,
      renderNotificationEmail({
        to: recipient.member.user.email,
        kind: n.kind,
        title: n.title,
        organizationName: ctx.organizationName,
        origin: this.config.getOrThrow<string>("WEB_ORIGIN"),
      }),
    );
    await this.tenant.withWorkerTenant(job.organizationId, (tx) =>
      tx.notificationDelivery.update({
        where: { id: delivery.id },
        data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 }, lastErrorCode: null },
      }),
    );
    return { outcome: "email-sent" };
  }
}
