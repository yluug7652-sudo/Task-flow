import { Injectable, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { OrganizationRole } from "@taskflow/shared";
import * as S from "@taskflow/shared";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  TenantDatabaseService,
  type AuthorizedMembership,
} from "../../database/tenant-database.service";
import { recordTeamChange } from "../audit/audit";
import { notifyMember } from "../notifications/notify";
import {
  assignableRoles,
  canAssignRole,
  canManageMember,
  hasOrganizationPermission,
  permissionsFor,
} from "./permissions";
import { roleLabels } from "./invitation.mail";
import { teamError, parseInput } from "./team-http";
import {
  type Tx,
  fingerprint,
  readCursor,
  page,
  literal,
  lockMembers,
  orphanedResponsibilities,
  orphanMessage,
} from "./team-shared";

type M = AuthorizedMembership;
type MemberRow = {
  id: string;
  role: OrganizationRole;
  status: "ACTIVE" | "SUSPENDED" | "REMOVED";
  joinedAt: Date;
  user: { displayName: string; email: string };
};
export function requirePermission(m: M, permission: Parameters<typeof hasOrganizationPermission>[1]) {
  if (!hasOrganizationPermission(m.role, permission))
    throw new ForbiddenException("Недостаточно прав");
}
function memberDto(actor: M, r: MemberRow) {
  const manage = canManageMember(actor, r) && r.status !== "REMOVED";
  return {
    id: r.id,
    displayName: r.user.displayName,
    ...(hasOrganizationPermission(actor.role, "members.read_email")
      ? { email: r.user.email }
      : {}),
    role: r.role,
    status: r.status,
    joinedAt: r.joinedAt,
    isSelf: r.id === actor.id,
    actions: {
      changeRole: manage
        ? assignableRoles(actor.role).filter((role) => role !== r.role)
        : [],
      deactivate: manage && r.status === "ACTIVE",
      reactivate: manage && r.status === "SUSPENDED",
      remove: manage,
      transferOwnership:
        actor.role === "OWNER" &&
        r.id !== actor.id &&
        r.status === "ACTIVE" &&
        (r.role === "ADMIN" || r.role === "MEMBER"),
    },
  };
}

@Injectable()
export class OrganizationsService {
  constructor(private readonly tenant: TenantDatabaseService) {}
  run<T>(
    userId: string,
    org: string,
    work: (tx: Tx, m: M) => Promise<T>,
    serializeMembers = false,
  ) {
    return this.tenant.withOrganization({ userId, organizationId: org }, work, {
      serializeMembers,
    });
  }

  /** Authenticated organization bootstrap: creator becomes OWNER atomically; bounded per user. */
  async create(userId: string, body: unknown) {
    const input = parseInput(S.organizationCreateSchema, body);
    const owned = await this.tenant.withUserDirectory(userId, (tx) =>
      tx.organizationMember.count({
        where: { userId, status: "ACTIVE", role: "OWNER", organization: { deletedAt: null } },
      }),
    );
    if (owned >= 20)
      throw teamError(409, "Можно владеть не более чем 20 организациями", "ORGANIZATION_LIMIT");
    const organizationId = randomUUID();
    return this.tenant.withNewOrganization({ userId, organizationId }, async (tx) => {
      const org = await tx.organization.create({
        data: { id: organizationId, name: input.name, slug: organizationId },
      });
      const member = await tx.organizationMember.create({
        data: { organizationId, userId, role: "OWNER" },
      });
      await recordTeamChange(tx, {
        organizationId,
        actorMemberId: member.id,
        action: "organization.created",
        resourceType: "Organization",
        resourceId: organizationId,
      });
      return { id: org.id, name: org.name, role: "OWNER", memberId: member.id };
    });
  }

  async overview(tx: Tx, org: string, m: M) {
    const o = await tx.organization.findUniqueOrThrow({ where: { id: org } });
    const manage = hasOrganizationPermission(m.role, "invitations.manage");
    const [members, workspaces, pending] = await Promise.all([
      hasOrganizationPermission(m.role, "members.read")
        ? tx.organizationMember.count({
            where: { organizationId: org, status: "ACTIVE", user: { deletedAt: null } },
          })
        : Promise.resolve(null),
      tx.workspace.count({
        where: {
          organizationId: org,
          deletedAt: null,
          archivedAt: null,
          OR: [
            { visibility: "ORGANIZATION" },
            { workspaceMemberRows: { some: { memberId: m.id } } },
          ],
        },
      }),
      manage
        ? tx.organizationInvitation.count({
            where: { organizationId: org, status: "PENDING", expiresAt: { gt: new Date() } },
          })
        : Promise.resolve(null),
    ]);
    return {
      id: o.id,
      name: o.name,
      version: o.version,
      createdAt: o.createdAt,
      role: m.role,
      memberId: m.id,
      permissions: permissionsFor(m.role),
      assignableRoles: assignableRoles(m.role),
      counts: { members, workspaces, pendingInvitations: pending },
    };
  }

  async updateSettings(tx: Tx, org: string, m: M, body: unknown) {
    requirePermission(m, "organization.manage");
    const input = parseInput(S.organizationUpdateSchema, body);
    const changed = await tx.organization.updateMany({
      where: { id: org, version: input.version, deletedAt: null },
      data: { name: input.name, version: { increment: 1 } },
    });
    if (changed.count !== 1)
      throw teamError(409, "Настройки изменились. Обновите страницу.", "STALE_VERSION");
    const o = await tx.organization.findUniqueOrThrow({ where: { id: org } });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "organization.settings_updated",
      resourceType: "Organization",
      resourceId: org,
      version: o.version,
      metadata: { fields: ["name"] },
    });
    return this.overview(tx, org, m);
  }

  async listMembers(tx: Tx, org: string, m: M, query: unknown) {
    requirePermission(m, "members.read");
    const q = parseInput(S.memberListQuerySchema, query);
    const manager = hasOrganizationPermission(m.role, "members.read_email");
    // Non-managers only ever see ACTIVE members and never emails (no membership metadata leak).
    const status = manager ? q.status : "ACTIVE";
    const fp = fingerprint({ org, m: m.id, q: q.q, status, kind: "members" });
    const c = readCursor(q.cursor, fp, { id: z.uuid() });
    const search = q.q ? literal(q.q) : undefined;
    const rows = await tx.organizationMember.findMany({
      where: {
        organizationId: org,
        status: status ?? { in: ["ACTIVE", "SUSPENDED"] },
        user: {
          deletedAt: null,
          ...(search
            ? {
                OR: [
                  { displayName: { contains: search, mode: "insensitive" } },
                  ...(manager
                    ? [{ email: { contains: search, mode: "insensitive" as const } }]
                    : []),
                ],
              }
            : {}),
        },
        ...(c ? { id: { gt: c.id } } : {}),
      },
      orderBy: { id: "asc" },
      take: q.limit + 1,
      select: {
        id: true,
        role: true,
        status: true,
        joinedAt: true,
        user: { select: { displayName: true, email: true } },
      },
    });
    const result = page(rows, q.limit, fp, (r) => ({ id: r.id }));
    return { ...result, data: result.data.map((r) => memberDto(m, r)) };
  }

  private async target(tx: Tx, org: string, id: string, lock = false) {
    parseInput(z.uuid(), id);
    if (lock)
      await tx.$queryRaw`SELECT id FROM "OrganizationMember" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
    const r = await tx.organizationMember.findFirst({
      where: { id, organizationId: org, user: { deletedAt: null } },
      select: {
        id: true,
        role: true,
        status: true,
        joinedAt: true,
        user: { select: { displayName: true, email: true } },
      },
    });
    if (!r) throw new NotFoundException("Участник не найден");
    return r;
  }

  async memberProfile(tx: Tx, org: string, m: M, id: string) {
    requirePermission(m, "members.read");
    const r = await this.target(tx, org, id);
    const manager = hasOrganizationPermission(m.role, "members.read_email");
    if (!manager && r.status !== "ACTIVE") throw new NotFoundException("Участник не найден");
    // Only workspaces the ACTOR can see are listed: no private workspace names leak.
    const workspaces = await tx.workspaceMember.findMany({
      where: {
        organizationId: org,
        memberId: id,
        workspace: {
          deletedAt: null,
          OR: [
            { visibility: "ORGANIZATION" },
            { workspaceMemberRows: { some: { memberId: m.id } } },
          ],
        },
      },
      take: 50,
      orderBy: { id: "asc" },
      select: { role: true, workspace: { select: { id: true, name: true, archivedAt: true } } },
    });
    const activity = hasOrganizationPermission(m.role, "audit.read")
      ? await tx.auditLog.findMany({
          where: { organizationId: org, resourceType: "OrganizationMember", resourceId: id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 20,
          select: { id: true, action: true, createdAt: true, metadata: true },
        })
      : [];
    return {
      member: memberDto(m, r),
      workspaces: workspaces.map((w) => ({ ...w.workspace, role: w.role })),
      activity,
    };
  }

  /** Serialize + re-read the ACTOR after the lock: a concurrently demoted admin loses authority. */
  private async lockedActor(tx: Tx, org: string, m: M): Promise<M> {
    await lockMembers(tx, org);
    const me = await tx.organizationMember.findFirst({
      where: { id: m.id, organizationId: org, status: "ACTIVE" },
      select: { id: true, role: true },
    });
    if (!me) throw new ForbiddenException("Organization access denied");
    return me;
  }

  async changeRole(tx: Tx, org: string, m: M, id: string, body: unknown) {
    const input = parseInput(S.memberRoleUpdateSchema, body);
    const actor = await this.lockedActor(tx, org, m);
    requirePermission(actor, "members.manage");
    const t = await this.target(tx, org, id, true);
    if (t.id === actor.id)
      throw teamError(403, "Нельзя изменить собственную роль", "SELF_CHANGE");
    if (t.role === "OWNER")
      throw teamError(403, "Роль владельца меняется только передачей владения", "OWNER_PROTECTED");
    if (!canManageMember(actor, t) || t.status === "REMOVED")
      throw teamError(403, "Недостаточно прав для управления этим участником", "RANK");
    if (!canAssignRole(actor.role, input.role))
      throw teamError(403, "Нельзя назначить роль выше своих полномочий", "ROLE_ESCALATION");
    if (t.role === input.role) return { member: memberDto(actor, t), changed: false };
    if (input.role === "GUEST") {
      const orphan = await orphanedResponsibilities(tx, org, id);
      if (orphan.projects || orphan.workspaces)
        throw teamError(409, orphanMessage(orphan), "LAST_RESPONSIBLE");
      // GUEST is read-only everywhere: stored workspace roles are reduced explicitly.
      await tx.workspaceMember.updateMany({
        where: { organizationId: org, memberId: id },
        data: { role: "VIEWER" },
      });
    }
    await tx.organizationMember.update({ where: { id }, data: { role: input.role } });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: actor.id,
      action: "member.role_changed",
      resourceType: "OrganizationMember",
      resourceId: id,
      metadata: { from: t.role, to: input.role },
    });
    if (t.status === "ACTIVE")
      await notifyMember(tx, {
        organizationId: org,
        recipientMemberId: id,
        kind: "SYSTEM",
        title: `Ваша роль в организации изменена: ${roleLabels[input.role]}`,
        payload: { type: "member.role_changed", from: t.role, to: input.role },
      });
    return { member: memberDto(actor, { ...t, role: input.role }), changed: true };
  }

  async setStatus(
    tx: Tx,
    org: string,
    m: M,
    id: string,
    next: "SUSPENDED" | "ACTIVE",
    body: unknown,
  ) {
    parseInput(S.memberConfirmSchema, body);
    const actor = await this.lockedActor(tx, org, m);
    requirePermission(actor, "members.manage");
    const t = await this.target(tx, org, id, true);
    if (t.id === actor.id) throw teamError(403, "Нельзя изменить собственный статус", "SELF_CHANGE");
    if (t.role === "OWNER") throw teamError(403, "Владельца нельзя деактивировать", "OWNER_PROTECTED");
    if (!canManageMember(actor, t))
      throw teamError(403, "Недостаточно прав для управления этим участником", "RANK");
    const from = next === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
    if (t.status !== from)
      throw teamError(409, "Статус участника уже изменён. Обновите список.", "STALE_STATUS");
    if (next === "SUSPENDED") {
      const orphan = await orphanedResponsibilities(tx, org, id);
      if (orphan.projects || orphan.workspaces)
        throw teamError(409, orphanMessage(orphan), "LAST_RESPONSIBLE");
    }
    await tx.organizationMember.update({
      where: { id },
      data: { status: next, statusChangedAt: new Date() },
    });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: actor.id,
      action: next === "SUSPENDED" ? "member.deactivated" : "member.reactivated",
      resourceType: "OrganizationMember",
      resourceId: id,
    });
    if (next === "ACTIVE")
      await notifyMember(tx, {
        organizationId: org,
        recipientMemberId: id,
        kind: "SYSTEM",
        title: "Ваш доступ к организации восстановлен",
        payload: { type: "member.reactivated" },
      });
    return { member: memberDto(actor, { ...t, status: next }) };
  }

  /** Removal keeps the row (history/FK) and revokes ALL workspace/project memberships atomically. */
  private async detach(tx: Tx, org: string, id: string) {
    const projects = await tx.projectMember.deleteMany({ where: { organizationId: org, memberId: id } });
    const workspaces = await tx.workspaceMember.deleteMany({ where: { organizationId: org, memberId: id } });
    await tx.organizationMember.update({
      where: { id },
      data: { status: "REMOVED", statusChangedAt: new Date() },
    });
    return { projectMemberships: projects.count, workspaceMemberships: workspaces.count };
  }

  async remove(tx: Tx, org: string, m: M, id: string, body: unknown) {
    parseInput(S.memberConfirmSchema, body);
    const actor = await this.lockedActor(tx, org, m);
    requirePermission(actor, "members.manage");
    const t = await this.target(tx, org, id, true);
    if (t.id === actor.id)
      throw teamError(403, "Чтобы уйти из организации, используйте «Покинуть организацию»", "SELF_CHANGE");
    if (t.role === "OWNER") throw teamError(403, "Владельца нельзя удалить", "OWNER_PROTECTED");
    if (!canManageMember(actor, t))
      throw teamError(403, "Недостаточно прав для управления этим участником", "RANK");
    if (t.status === "REMOVED") return { removed: false, member: memberDto(actor, t) };
    const orphan = await orphanedResponsibilities(tx, org, id);
    if (orphan.projects || orphan.workspaces)
      throw teamError(409, orphanMessage(orphan), "LAST_RESPONSIBLE");
    const counts = await this.detach(tx, org, id);
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: actor.id,
      action: "member.removed",
      resourceType: "OrganizationMember",
      resourceId: id,
      metadata: counts,
    });
    return { removed: true, member: memberDto(actor, { ...t, status: "REMOVED" }) };
  }

  async leave(tx: Tx, org: string, m: M, body: unknown) {
    parseInput(S.memberConfirmSchema, body);
    const actor = await this.lockedActor(tx, org, m);
    if (actor.role === "OWNER") {
      const owners = await tx.organizationMember.count({
        where: { organizationId: org, role: "OWNER", status: "ACTIVE", id: { not: actor.id }, user: { deletedAt: null } },
      });
      if (!owners)
        throw teamError(409, "Вы единственный владелец. Сначала передайте владение.", "LAST_OWNER");
    }
    const orphan = await orphanedResponsibilities(tx, org, actor.id);
    if (orphan.projects || orphan.workspaces)
      throw teamError(409, orphanMessage(orphan), "LAST_RESPONSIBLE");
    const counts = await this.detach(tx, org, actor.id);
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: actor.id,
      action: "member.left",
      resourceType: "OrganizationMember",
      resourceId: actor.id,
      metadata: counts,
    });
    return { left: true };
  }

  async transferOwnership(tx: Tx, org: string, m: M, body: unknown) {
    const input = parseInput(S.ownershipTransferSchema, body);
    const actor = await this.lockedActor(tx, org, m);
    requirePermission(actor, "ownership.transfer");
    const o = await tx.organization.findUniqueOrThrow({ where: { id: org } });
    if (input.confirmName !== o.name)
      throw teamError(400, "Для подтверждения введите точное название организации", "CONFIRMATION");
    const t = await this.target(tx, org, input.targetMemberId, true);
    if (t.id === actor.id) throw teamError(400, "Выберите другого участника", "SELF_CHANGE");
    if (t.status !== "ACTIVE" || (t.role !== "ADMIN" && t.role !== "MEMBER"))
      throw teamError(409, "Владение можно передать только активному администратору или участнику", "TARGET_INVALID");
    // Atomic swap under the members lock: there is never a moment without an OWNER.
    await tx.organizationMember.update({ where: { id: t.id }, data: { role: "OWNER" } });
    await tx.organizationMember.update({ where: { id: actor.id }, data: { role: "ADMIN" } });
    await tx.organization.update({ where: { id: org }, data: { version: { increment: 1 } } });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: actor.id,
      action: "ownership.transferred",
      resourceType: "Organization",
      resourceId: org,
      version: o.version + 1,
      metadata: { fromMemberId: actor.id, toMemberId: t.id, previousTargetRole: t.role },
    });
    await notifyMember(tx, {
      organizationId: org,
      recipientMemberId: t.id,
      kind: "SYSTEM",
      title: "Вы стали владельцем организации",
      payload: { type: "ownership.transferred" },
    });
    return { ownerMemberId: t.id, previousOwnerRole: "ADMIN" };
  }

  async audit(tx: Tx, org: string, m: M, query: unknown) {
    requirePermission(m, "audit.read");
    const q = parseInput(S.auditQuerySchema, query);
    const fp = fingerprint({ org, m: m.id, action: q.action, kind: "audit" });
    const c = readCursor(q.cursor, fp, { id: z.uuid(), at: z.iso.datetime() });
    const rows = await tx.auditLog.findMany({
      where: {
        organizationId: org,
        ...(q.action ? { action: { startsWith: q.action } } : {}),
        ...(c
          ? {
              OR: [
                { createdAt: { lt: new Date(c.at) } },
                { createdAt: new Date(c.at), id: { lt: c.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: q.limit + 1,
      select: {
        id: true,
        action: true,
        resourceType: true,
        resourceId: true,
        metadata: true,
        createdAt: true,
        actor: { select: { id: true, user: { select: { displayName: true } } } },
      },
    });
    const result = page(rows, q.limit, fp, (r) => ({ id: r.id, at: r.createdAt.toISOString() }));
    return {
      ...result,
      data: result.data.map((r) => ({
        id: r.id,
        action: r.action,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        metadata: r.metadata,
        createdAt: r.createdAt,
        actor: r.actor ? { memberId: r.actor.id, displayName: r.actor.user.displayName } : null,
      })),
    };
  }

  /** Read-only list of the caller's own in-app team notifications (center/read-state is PHASE8). */
  async notifications(tx: Tx, org: string, m: M) {
    const rows = await tx.notification.findMany({
      where: { organizationId: org, recipientId: m.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 20,
      select: { id: true, kind: true, title: true, readAt: true, createdAt: true, payload: true },
    });
    return { data: rows };
  }
}
