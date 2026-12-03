import { Injectable, ForbiddenException, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, type OrganizationInvitation } from "@prisma/client";
import * as S from "@taskflow/shared";
import { z } from "zod";
import {
  TenantDatabaseService,
  type AuthorizedMembership,
} from "../../database/tenant-database.service";
import { digest, secret } from "../auth/auth.security";
import { recordTeamChange } from "../audit/audit";
import { notifyMember } from "../notifications/notify";
import { canAssignRole, hasOrganizationPermission } from "./permissions";
import { InvitationMailer, renderInvitation, renderRevocation } from "./invitation.mail";
import { teamError, parseInput } from "./team-http";
import { type Tx, fingerprint, readCursor, page, maskEmail } from "./team-shared";

type M = AuthorizedMembership;
type Effective = S.TeamInvitation["status"];
const PENDING_LIMIT = 200;
export function effectiveStatus(
  i: Pick<OrganizationInvitation, "status" | "expiresAt">,
  now = new Date(),
): Effective {
  return i.status === "PENDING" && i.expiresAt <= now ? "EXPIRED" : i.status;
}
const unavailable = () =>
  teamError(404, "Приглашение недействительно или не найдено", "NOT_FOUND");

@Injectable()
export class InvitationsService {
  constructor(
    private readonly tenant: TenantDatabaseService,
    private readonly mailer: InvitationMailer,
    private readonly config: ConfigService,
  ) {}
  private ttl() {
    return this.config.getOrThrow<number>("INVITATION_TTL_SECONDS") * 1000;
  }
  private dto(m: M, i: OrganizationInvitation & { invitedBy: { user: { displayName: string } } }) {
    return {
      id: i.id,
      email: i.email,
      role: i.role,
      status: effectiveStatus(i),
      invitedBy: i.invitedBy.user.displayName,
      createdAt: i.createdAt,
      expiresAt: i.expiresAt,
      lastSentAt: i.lastSentAt,
      sendCount: i.sendCount,
      deliveryStatus: i.deliveryStatus,
      acceptedAt: i.acceptedAt,
      revokedAt: i.revokedAt,
      declinedAt: i.declinedAt,
      canManage: i.status === "PENDING" && canAssignRole(m.role, i.role),
    };
  }
  private requireManager(m: M) {
    if (!hasOrganizationPermission(m.role, "members.invite"))
      throw new ForbiddenException("Недостаточно прав для приглашений");
  }
  private async markExpired(tx: Tx, org: string, i: OrganizationInvitation, actor: string | null) {
    await tx.organizationInvitation.update({
      where: { id: i.id },
      data: { status: "EXPIRED", expiredAt: new Date() },
    });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: actor,
      action: "invitation.expired",
      resourceType: "OrganizationInvitation",
      resourceId: i.id,
    });
  }

  async list(tx: Tx, org: string, m: M, query: unknown) {
    this.requireManager(m);
    const q = parseInput(S.invitationListQuerySchema, query);
    const fp = fingerprint({ org, m: m.id, status: q.status, kind: "invitations" });
    const c = readCursor(q.cursor, fp, { id: z.uuid(), at: z.iso.datetime() });
    const now = new Date();
    const status: Prisma.OrganizationInvitationWhereInput =
      q.status === "PENDING"
        ? { status: "PENDING", expiresAt: { gt: now } }
        : q.status === "EXPIRED"
          ? { OR: [{ status: "EXPIRED" }, { status: "PENDING", expiresAt: { lte: now } }] }
          : q.status
            ? { status: q.status }
            : {};
    const rows = await tx.organizationInvitation.findMany({
      where: {
        organizationId: org,
        AND: [
          status,
          c
            ? {
                OR: [
                  { createdAt: { lt: new Date(c.at) } },
                  { createdAt: new Date(c.at), id: { lt: c.id } },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: q.limit + 1,
      include: { invitedBy: { select: { user: { select: { displayName: true } } } } },
    });
    const result = page(rows, q.limit, fp, (r) => ({ id: r.id, at: r.createdAt.toISOString() }));
    return { ...result, data: result.data.map((r) => this.dto(m, r)) };
  }

  /** Returns the raw token ONLY to the caller for immediate mail delivery; it is never stored/logged. */
  async create(tx: Tx, org: string, m: M, body: unknown) {
    this.requireManager(m);
    const input = parseInput(S.invitationCreateSchema, body);
    if (!canAssignRole(m.role, input.role))
      throw teamError(403, "Нельзя пригласить с ролью выше своих полномочий", "ROLE_ESCALATION");
    // Serialize concurrent invites of the same normalized address; partial UNIQUE is the DB backstop.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('taskflow:invite:' || ${org} || ':' || ${input.email}))::text`;
    const user = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
    if (user) {
      const existing = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: org, userId: user.id } },
        select: { status: true },
      });
      if (existing?.status === "ACTIVE")
        throw teamError(409, "Этот адрес уже состоит в организации", "ALREADY_MEMBER");
      if (existing?.status === "SUSPENDED")
        throw teamError(409, "Участник деактивирован — восстановите его доступ в списке участников", "SUSPENDED_MEMBER");
    }
    const open = await tx.organizationInvitation.findFirst({
      where: { organizationId: org, email: input.email, status: "PENDING" },
    });
    if (open && open.expiresAt > new Date())
      throw teamError(409, "Приглашение уже отправлено. Используйте повторную отправку.", "ALREADY_INVITED");
    if (open) await this.markExpired(tx, org, open, m.id);
    const pending = await tx.organizationInvitation.count({
      where: { organizationId: org, status: "PENDING" },
    });
    if (pending >= PENDING_LIMIT)
      throw teamError(409, "Слишком много ожидающих приглашений. Отзовите неактуальные.", "PENDING_LIMIT");
    const token = secret();
    let invitation: OrganizationInvitation;
    try {
      invitation = await tx.organizationInvitation.create({
        data: {
          organizationId: org,
          email: input.email,
          role: input.role,
          tokenHash: digest(token),
          invitedById: m.id,
          expiresAt: new Date(Date.now() + this.ttl()),
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
        throw teamError(409, "Приглашение уже отправлено. Используйте повторную отправку.", "ALREADY_INVITED");
      throw e;
    }
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "invitation.created",
      resourceType: "OrganizationInvitation",
      resourceId: invitation.id,
      metadata: { role: input.role },
    });
    return { invitation, token, mail: await this.mailContext(tx, org, m) };
  }
  private async mailContext(tx: Tx, org: string, m: M) {
    const [o, inviter] = await Promise.all([
      tx.organization.findUniqueOrThrow({ where: { id: org }, select: { name: true } }),
      tx.organizationMember.findUniqueOrThrow({
        where: { id: m.id },
        select: { user: { select: { displayName: true } } },
      }),
    ]);
    return { organizationName: o.name, inviterName: inviter.user.displayName };
  }
  private async managed(tx: Tx, org: string, m: M, id: string) {
    this.requireManager(m);
    parseInput(z.uuid(), id);
    await tx.$queryRaw`SELECT id FROM "OrganizationInvitation" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
    const i = await tx.organizationInvitation.findFirst({ where: { id, organizationId: org } });
    if (!i) throw new NotFoundException("Приглашение не найдено");
    if (!canAssignRole(m.role, i.role))
      throw teamError(403, "Недостаточно прав для этого приглашения", "ROLE_ESCALATION");
    if (i.status !== "PENDING")
      throw teamError(409, "Приглашение уже закрыто", "NOT_PENDING");
    return i;
  }
  /** Rotates the token (old link stops working) and renews expiry. Rate limited by the caller. */
  async resend(tx: Tx, org: string, m: M, id: string) {
    const i = await this.managed(tx, org, m, id);
    if (i.lastSentAt && Date.now() - i.lastSentAt.getTime() < 60_000)
      throw teamError(429, "Повторная отправка возможна не чаще раза в минуту", "COOLDOWN");
    const token = secret();
    const invitation = await tx.organizationInvitation.update({
      where: { id },
      data: {
        tokenHash: digest(token),
        expiresAt: new Date(Date.now() + this.ttl()),
        deliveryStatus: "PENDING",
      },
    });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "invitation.resent",
      resourceType: "OrganizationInvitation",
      resourceId: id,
      metadata: { sendCount: i.sendCount + 1 },
    });
    return { invitation, token, mail: await this.mailContext(tx, org, m) };
  }
  async revoke(tx: Tx, org: string, m: M, id: string) {
    const i = await this.managed(tx, org, m, id);
    const invitation = await tx.organizationInvitation.update({
      where: { id },
      data: { status: "REVOKED", revokedAt: new Date() },
    });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "invitation.revoked",
      resourceType: "OrganizationInvitation",
      resourceId: id,
      metadata: { wasExpired: i.expiresAt <= new Date() },
    });
    return { invitation, mail: await this.mailContext(tx, org, m) };
  }
  async markDelivery(userId: string, org: string, id: string, sent: boolean) {
    // Separate short transaction AFTER the invitation commit: mail is never sent for an uncommitted row.
    return this.tenant.withOrganization({ userId, organizationId: org }, async (tx, m) => {
      const updated = await tx.organizationInvitation.update({
        where: { id },
        data: {
          deliveryStatus: sent ? "SENT" : "FAILED",
          ...(sent ? { lastSentAt: new Date(), sendCount: { increment: 1 } } : {}),
        },
        include: { invitedBy: { select: { user: { select: { displayName: true } } } } },
      });
      return this.dto(m, updated);
    });
  }
  async deliver(
    userId: string,
    org: string,
    kind: "invitation" | "invitation-resend",
    created: { invitation: OrganizationInvitation; token: string; mail: { organizationName: string; inviterName: string } },
  ) {
    const sent = await this.mailer.send(
      renderInvitation(
        kind,
        {
          to: created.invitation.email,
          organizationName: created.mail.organizationName,
          inviterName: created.mail.inviterName,
          role: created.invitation.role,
          expiresAt: created.invitation.expiresAt,
        },
        this.mailer.link(org, created.token),
      ),
    );
    return {
      invitation: await this.markDelivery(userId, org, created.invitation.id, sent),
      delivery: { sent, transport: this.mailer.transport },
    };
  }
  async notifyRevoked(email: string, organizationName: string) {
    return this.mailer.send(renderRevocation({ to: email, organizationName }));
  }

  // ---------- Invitee side: authenticated user, not necessarily a member ----------
  /** Own pending invitations (RLS invitee_directory + explicit email filter), max 20, no N+1 per row. */
  async inbox(userId: string) {
    return this.tenant.withInvitee({ userId, organizationId: null }, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const rows = await tx.organizationInvitation.findMany({
        where: { email: user.email, status: "PENDING", expiresAt: { gt: new Date() } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 20,
      });
      const out = [];
      for (const org of [...new Set(rows.map((r) => r.organizationId))]) {
        // Read display data of each inviting organization in its own transaction-local scope.
        await tx.$queryRaw`SELECT set_config('app.organization_id', ${org}, true)`;
        const o = await tx.organization.findFirst({ where: { id: org, deletedAt: null }, select: { name: true } });
        const subset = rows.filter((r) => r.organizationId === org);
        const inviters = await tx.organizationMember.findMany({
          where: { organizationId: org, id: { in: subset.map((r) => r.invitedById) } },
          select: { id: true, user: { select: { displayName: true } } },
        });
        if (!o) continue;
        for (const r of subset)
          out.push({
            id: r.id,
            organizationId: org,
            organizationName: o.name,
            invitedBy: inviters.find((x) => x.id === r.invitedById)?.user.displayName ?? "Участник организации",
            role: r.role,
            expiresAt: r.expiresAt,
            status: "PENDING" as const,
          });
      }
      await tx.$queryRaw`SELECT set_config('app.organization_id', '', true)`;
      return { data: out };
    });
  }
  private async locate(tx: Tx, input: z.infer<typeof S.invitationRespondSchema>, lock: boolean) {
    const where =
      "token" in input
        ? Prisma.sql`"tokenHash" = ${digest(input.token)}`
        : Prisma.sql`id = ${input.invitationId}::uuid`;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "OrganizationInvitation"
      WHERE "organizationId" = ${input.organizationId}::uuid AND ${where}
      ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
    if (!rows[0]) throw unavailable();
    return tx.organizationInvitation.findUniqueOrThrow({ where: { id: rows[0].id } });
  }
  async preview(userId: string, body: unknown) {
    const input = parseInput(S.invitationRespondSchema, body);
    return this.tenant.withInvitee({ userId, organizationId: input.organizationId }, async (tx) => {
      const i = await this.locate(tx, input, false);
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const o = await tx.organization.findFirst({ where: { id: i.organizationId, deletedAt: null } });
      if (!o) throw unavailable();
      const inviter = await tx.organizationMember.findUnique({
        where: { id: i.invitedById },
        select: { user: { select: { displayName: true } } },
      });
      const own = i.email === user.email;
      // By id (inbox) only the addressee may look; by token the holder sees who/where, never the email.
      if (!own && !("token" in input)) throw unavailable();
      return {
        id: i.id,
        organizationId: o.id,
        organizationName: o.name,
        invitedBy: inviter?.user.displayName ?? "Участник организации",
        role: i.role,
        expiresAt: i.expiresAt,
        status: own ? effectiveStatus(i) : "WRONG_ACCOUNT",
        ...(own ? {} : { invitedEmailHint: maskEmail(i.email) }),
      };
    });
  }
  /**
   * Transactional, idempotent, single-use acceptance/decline. The invitation row is locked FOR UPDATE,
   * so concurrent attempts serialize: exactly one transition, the rest observe the final state.
   */
  async respond(userId: string, body: unknown, action: "accept" | "decline") {
    const input = parseInput(S.invitationRespondSchema, body);
    const outcome = await this.tenant.withInvitee(
      { userId, organizationId: input.organizationId },
      async (tx) => {
        const i = await this.locate(tx, input, true);
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (user.deletedAt || !user.emailVerifiedAt) throw unavailable();
        if (i.email !== user.email) {
          if (!("token" in input)) throw unavailable();
          return { kind: "wrong" as const, hint: maskEmail(i.email) };
        }
        const org = i.organizationId;
        const o = await tx.organization.findFirst({ where: { id: org, deletedAt: null } });
        if (!o) throw unavailable();
        const existing = await tx.organizationMember.findUnique({
          where: { organizationId_userId: { organizationId: org, userId } },
        });
        if (i.status === "ACCEPTED") {
          if (action === "accept" && existing?.status === "ACTIVE" && existing.id === i.acceptedMemberId)
            return { kind: "done" as const, already: true, organizationId: org, memberId: existing.id };
          return { kind: "closed" as const, reason: "USED" };
        }
        if (i.status === "DECLINED" && action === "decline")
          return { kind: "done" as const, already: true, organizationId: org, memberId: null };
        if (i.status !== "PENDING") return { kind: "closed" as const, reason: i.status };
        if (i.expiresAt <= new Date()) {
          await this.markExpired(tx, org, i, null);
          return { kind: "closed" as const, reason: "EXPIRED" };
        }
        const inviterActive = await tx.organizationMember.findFirst({
          where: { id: i.invitedById, organizationId: org, status: "ACTIVE" },
          select: { id: true },
        });
        if (action === "decline") {
          await tx.organizationInvitation.update({
            where: { id: i.id },
            data: { status: "DECLINED", declinedAt: new Date() },
          });
          await recordTeamChange(tx, {
            organizationId: org,
            actorMemberId: null,
            action: "invitation.declined",
            resourceType: "OrganizationInvitation",
            resourceId: i.id,
          });
          if (inviterActive)
            await notifyMember(tx, {
              organizationId: org,
              recipientMemberId: inviterActive.id,
              kind: "INVITATION",
              title: "Приглашение в организацию отклонено",
              payload: { type: "invitation.declined", invitationId: i.id },
            });
          return { kind: "done" as const, already: false, organizationId: org, memberId: null };
        }
        if (existing?.status === "SUSPENDED")
          return { kind: "closed" as const, reason: "SUSPENDED_MEMBER" };
        // Serializes with concurrent role/removal changes of this organization.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('taskflow:members:' || ${org}))::text`;
        let memberId: string;
        if (existing?.status === "ACTIVE") memberId = existing.id;
        else if (existing) {
          memberId = (
            await tx.organizationMember.update({
              where: { id: existing.id },
              data: { status: "ACTIVE", role: i.role, joinedAt: new Date(), statusChangedAt: new Date() },
            })
          ).id;
        } else
          memberId = (
            await tx.organizationMember.create({
              data: { organizationId: org, userId, role: i.role },
            })
          ).id;
        await tx.organizationInvitation.update({
          where: { id: i.id },
          data: { status: "ACCEPTED", acceptedAt: new Date(), acceptedMemberId: memberId },
        });
        await recordTeamChange(tx, {
          organizationId: org,
          actorMemberId: memberId,
          action: "invitation.accepted",
          resourceType: "OrganizationInvitation",
          resourceId: i.id,
          metadata: { role: i.role, alreadyMember: existing?.status === "ACTIVE" },
        });
        if (inviterActive)
          await notifyMember(tx, {
            organizationId: org,
            recipientMemberId: inviterActive.id,
            kind: "INVITATION",
            title: "Приглашение в организацию принято",
            payload: { type: "invitation.accepted", invitationId: i.id, memberId },
          });
        return { kind: "done" as const, already: false, organizationId: org, memberId };
      },
    );
    if (outcome.kind === "wrong")
      throw teamError(
        403,
        `Приглашение адресовано другому email (${outcome.hint}). Войдите в аккаунт с этим адресом.`,
        "WRONG_ACCOUNT",
      );
    if (outcome.kind === "closed") {
      const messages: Record<string, string> = {
        EXPIRED: "Срок действия приглашения истёк. Попросите отправить новое.",
        REVOKED: "Приглашение отозвано.",
        DECLINED: "Приглашение уже отклонено.",
        USED: "Приглашение уже использовано.",
        SUSPENDED_MEMBER: "Ваш доступ к этой организации приостановлен администратором.",
      };
      throw teamError(
        outcome.reason === "SUSPENDED_MEMBER" ? 409 : 410,
        messages[outcome.reason] ?? "Приглашение недоступно.",
        outcome.reason,
      );
    }
    return {
      status: action === "accept" ? "ACCEPTED" : "DECLINED",
      alreadyProcessed: outcome.already,
      organizationId: outcome.organizationId,
      memberId: outcome.memberId,
    };
  }
}
