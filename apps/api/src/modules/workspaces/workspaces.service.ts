import { Injectable, ForbiddenException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import * as S from "@taskflow/shared";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  TenantDatabaseService,
  type AuthorizedMembership,
} from "../../database/tenant-database.service";
import { recordTeamChange } from "../audit/audit";
import { notifyMember } from "../notifications/notify";
import { allowedWorkspaceRoles, hasOrganizationPermission } from "../organizations/permissions";
import { teamError, parseInput } from "../organizations/team-http";
import {
  type Tx,
  fingerprint,
  readCursor,
  page,
  literal,
  orphanedResponsibilities,
  orphanMessage,
} from "../organizations/team-shared";

type M = AuthorizedMembership;
const WORKSPACE_LIMIT = 200;
/** Same visibility rule as PHASE5 project-access/calendar: ORGANIZATION or explicit WorkspaceMember. */
export function visibleWorkspaces(org: string, m: M): Prisma.WorkspaceWhereInput {
  return {
    organizationId: org,
    deletedAt: null,
    OR: [
      { visibility: "ORGANIZATION" },
      { workspaceMemberRows: { some: { memberId: m.id } } },
    ],
  };
}
/**
 * Workspace management: non-GUEST AND (workspace ADMIN, or org OWNER/ADMIN for a workspace they can
 * already see). Org admins get NO bypass into PRIVATE workspaces they are not members of.
 */
export function canManageWorkspace(m: M, myRole: string | null) {
  if (m.role === "GUEST") return false;
  return myRole === "ADMIN" || hasOrganizationPermission(m.role, "workspace.manage_visible");
}
const include = (m: M) =>
  ({
    workspaceMemberRows: { where: { memberId: m.id }, take: 1, select: { role: true } },
    _count: {
      select: {
        workspaceMemberRows: { where: { member: { status: "ACTIVE" } } },
        projectRows: { where: { deletedAt: null } },
      },
    },
  }) satisfies Prisma.WorkspaceInclude;
type Row = Prisma.WorkspaceGetPayload<{ include: ReturnType<typeof include> }>;
function dto(m: M, w: Row) {
  const role = w.workspaceMemberRows[0]?.role ?? null;
  return {
    id: w.id,
    name: w.name,
    visibility: w.visibility,
    archivedAt: w.archivedAt,
    version: w.version,
    createdAt: w.createdAt,
    role,
    memberCount: w._count.workspaceMemberRows,
    projectCount: w._count.projectRows,
    canManage: canManageWorkspace(m, role),
  };
}

@Injectable()
export class WorkspacesService {
  constructor(private readonly tenant: TenantDatabaseService) {}
  run<T>(userId: string, org: string, work: (tx: Tx, m: M) => Promise<T>) {
    return this.tenant.withOrganization({ userId, organizationId: org }, work);
  }
  async list(tx: Tx, org: string, m: M, query: unknown) {
    const q = parseInput(S.workspaceListQuerySchema, query);
    const fp = fingerprint({ org, m: m.id, q: q.q, archived: q.archived, kind: "workspaces" });
    const c = readCursor(q.cursor, fp, { id: z.uuid() });
    const rows = await tx.workspace.findMany({
      where: {
        ...visibleWorkspaces(org, m),
        archivedAt: q.archived === "true" ? { not: null } : null,
        ...(q.q ? { name: { contains: literal(q.q), mode: "insensitive" } } : {}),
        ...(c ? { id: { gt: c.id } } : {}),
      },
      orderBy: { id: "asc" },
      take: q.limit + 1,
      include: include(m),
    });
    const result = page(rows, q.limit, fp, (r) => ({ id: r.id }));
    return { ...result, data: result.data.map((w) => dto(m, w)) };
  }
  async create(tx: Tx, org: string, m: M, body: unknown) {
    if (!hasOrganizationPermission(m.role, "workspace.create")) throw new ForbiddenException();
    const input = parseInput(S.workspaceCreateSchema, body);
    if ((await tx.workspace.count({ where: { organizationId: org, deletedAt: null } })) >= WORKSPACE_LIMIT)
      throw teamError(409, `Не более ${WORKSPACE_LIMIT} пространств в организации`, "WORKSPACE_LIMIT");
    const w = await tx.workspace.create({
      data: {
        organizationId: org,
        name: input.name,
        slug: randomUUID(),
        visibility: input.visibility ?? "ORGANIZATION",
      },
    });
    await tx.workspaceMember.create({
      data: { organizationId: org, workspaceId: w.id, memberId: m.id, role: "ADMIN" },
    });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "workspace.created",
      resourceType: "Workspace",
      resourceId: w.id,
      metadata: { visibility: w.visibility },
    });
    return this.detail(tx, org, m, w.id);
  }
  private async access(tx: Tx, org: string, m: M, id: string, manage = false, lock = false) {
    parseInput(z.uuid(), id);
    if (lock)
      await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
    const w = await tx.workspace.findFirst({
      where: { ...visibleWorkspaces(org, m), id },
      include: include(m),
    });
    if (!w) throw new NotFoundException("Пространство не найдено");
    const view = dto(m, w);
    if (manage && !view.canManage)
      throw new ForbiddenException("Недостаточно прав для управления пространством");
    return view;
  }
  detail(tx: Tx, org: string, m: M, id: string) {
    return this.access(tx, org, m, id);
  }
  async update(tx: Tx, org: string, m: M, id: string, body: unknown) {
    const input = parseInput(S.workspaceUpdateSchema, body);
    const w = await this.access(tx, org, m, id, true, true);
    if (w.archivedAt) throw teamError(409, "Пространство в архиве", "ARCHIVED");
    const { version, ...data } = input;
    const changed = await tx.workspace.updateMany({
      where: { id, organizationId: org, version },
      data: { ...data, version: { increment: 1 } },
    });
    if (changed.count !== 1)
      throw teamError(409, "Пространство изменилось. Обновите страницу.", "STALE_VERSION");
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "workspace.updated",
      resourceType: "Workspace",
      resourceId: id,
      version: version + 1,
      metadata: { fields: Object.keys(data) },
    });
    return this.access(tx, org, m, id);
  }
  async archive(tx: Tx, org: string, m: M, id: string, body: unknown, archived: boolean) {
    const input = parseInput(S.workspaceArchiveSchema, body);
    const w = await this.access(tx, org, m, id, true, true);
    if (!!w.archivedAt === archived)
      throw teamError(409, archived ? "Пространство уже в архиве" : "Пространство не в архиве", "STALE_STATUS");
    const changed = await tx.workspace.updateMany({
      where: { id, organizationId: org, version: input.version },
      data: { archivedAt: archived ? new Date() : null, version: { increment: 1 } },
    });
    if (changed.count !== 1)
      throw teamError(409, "Пространство изменилось. Обновите страницу.", "STALE_VERSION");
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: archived ? "workspace.archived" : "workspace.unarchived",
      resourceType: "Workspace",
      resourceId: id,
      version: input.version + 1,
    });
    return this.access(tx, org, m, id);
  }
  async members(tx: Tx, org: string, m: M, id: string, query: unknown) {
    if (!hasOrganizationPermission(m.role, "members.read"))
      throw new ForbiddenException("Недостаточно прав");
    const w = await this.access(tx, org, m, id);
    const q = parseInput(S.projectPageSchema, query);
    const fp = fingerprint({ org, m: m.id, id, kind: "workspace-members" });
    const c = readCursor(q.cursor, fp, { id: z.uuid() });
    const email = w.canManage || hasOrganizationPermission(m.role, "members.read_email");
    const rows = await tx.workspaceMember.findMany({
      where: {
        organizationId: org,
        workspaceId: id,
        member: { status: "ACTIVE", user: { deletedAt: null } },
        ...(c ? { id: { gt: c.id } } : {}),
      },
      orderBy: { id: "asc" },
      take: q.limit + 1,
      select: {
        id: true,
        role: true,
        createdAt: true,
        member: { select: { id: true, role: true, user: { select: { displayName: true, email: true } } } },
      },
    });
    const result = page(rows, q.limit, fp, (r) => ({ id: r.id }));
    return {
      ...result,
      data: result.data.map((r) => ({
        memberId: r.member.id,
        displayName: r.member.user.displayName,
        ...(email ? { email: r.member.user.email } : {}),
        organizationRole: r.member.role,
        role: r.role,
        addedAt: r.createdAt,
        isSelf: r.member.id === m.id,
        allowedRoles: allowedWorkspaceRoles(r.member.role),
      })),
    };
  }
  /** ACTIVE org members not yet in this workspace (managers only), bounded search. */
  async candidates(tx: Tx, org: string, m: M, id: string, query: unknown) {
    await this.access(tx, org, m, id, true);
    const q = parseInput(z.strictObject({ q: z.string().trim().min(1).max(100).optional() }), query);
    const rows = await tx.organizationMember.findMany({
      where: {
        organizationId: org,
        status: "ACTIVE",
        workspaceMemberRows: { none: { workspaceId: id } },
        user: {
          deletedAt: null,
          ...(q.q
            ? {
                OR: [
                  { displayName: { contains: literal(q.q), mode: "insensitive" } },
                  { email: { contains: literal(q.q), mode: "insensitive" } },
                ],
              }
            : {}),
        },
      },
      orderBy: { id: "asc" },
      take: 20,
      select: { id: true, role: true, user: { select: { displayName: true, email: true } } },
    });
    return {
      data: rows.map((r) => ({
        memberId: r.id,
        displayName: r.user.displayName,
        email: r.user.email,
        organizationRole: r.role,
        allowedRoles: allowedWorkspaceRoles(r.role),
      })),
    };
  }
  async addMember(tx: Tx, org: string, m: M, id: string, body: unknown) {
    const input = parseInput(S.workspaceMemberAddSchema, body);
    const w = await this.access(tx, org, m, id, true, true);
    if (w.archivedAt) throw teamError(409, "Пространство в архиве", "ARCHIVED");
    // Target must be an ACTIVE member of THIS organization (tenant FK + RLS also enforce the org).
    const target = await tx.organizationMember.findFirst({
      where: { id: input.memberId, organizationId: org, status: "ACTIVE", user: { deletedAt: null } },
      select: { id: true, role: true },
    });
    if (!target) throw teamError(400, "Участник организации недоступен", "MEMBER_UNAVAILABLE");
    if (!allowedWorkspaceRoles(target.role).includes(input.role))
      throw teamError(400, "Гость может быть только наблюдателем пространства", "ROLE_NOT_ALLOWED");
    const existing = await tx.workspaceMember.findFirst({
      where: { organizationId: org, workspaceId: id, memberId: target.id },
    });
    if (existing) throw teamError(409, "Участник уже в пространстве", "ALREADY_MEMBER");
    await tx.workspaceMember.create({
      data: { organizationId: org, workspaceId: id, memberId: target.id, role: input.role },
    });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "workspace.member_added",
      resourceType: "Workspace",
      resourceId: id,
      version: w.version,
      metadata: { memberId: target.id, role: input.role },
    });
    if (target.id !== m.id)
      await notifyMember(tx, {
        organizationId: org,
        recipientMemberId: target.id,
        kind: "SYSTEM",
        title: "Вас добавили в рабочее пространство",
        payload: { type: "workspace.member_added", workspaceId: id },
      });
    return this.access(tx, org, m, id);
  }
  private async membership(tx: Tx, org: string, id: string, memberId: string) {
    parseInput(z.uuid(), memberId);
    const row = await tx.workspaceMember.findFirst({
      where: { organizationId: org, workspaceId: id, memberId },
      select: { id: true, role: true, member: { select: { role: true, status: true } } },
    });
    if (!row) throw new NotFoundException("Участник пространства не найден");
    return row;
  }
  private async lastPrivateAdmin(tx: Tx, org: string, w: { id: string; visibility: string }, memberId: string) {
    if (w.visibility !== "PRIVATE") return false;
    const others = await tx.workspaceMember.count({
      where: {
        organizationId: org,
        workspaceId: w.id,
        memberId: { not: memberId },
        role: "ADMIN",
        member: { status: "ACTIVE", role: { not: "GUEST" }, user: { deletedAt: null } },
      },
    });
    return others === 0;
  }
  async updateMember(tx: Tx, org: string, m: M, id: string, memberId: string, body: unknown) {
    const input = parseInput(S.workspaceMemberUpdateSchema, body);
    const w = await this.access(tx, org, m, id, true, true);
    if (w.archivedAt) throw teamError(409, "Пространство в архиве", "ARCHIVED");
    const row = await this.membership(tx, org, id, memberId);
    if (!allowedWorkspaceRoles(row.member.role).includes(input.role))
      throw teamError(400, "Гость может быть только наблюдателем пространства", "ROLE_NOT_ALLOWED");
    if (row.role === input.role) return this.access(tx, org, m, id);
    if (row.role === "ADMIN" && (await this.lastPrivateAdmin(tx, org, w, memberId)))
      throw teamError(409, "Нельзя понизить последнего администратора приватного пространства", "LAST_ADMIN");
    await tx.workspaceMember.update({ where: { id: row.id }, data: { role: input.role } });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "workspace.member_role_changed",
      resourceType: "Workspace",
      resourceId: id,
      version: w.version,
      metadata: { memberId, from: row.role, to: input.role },
    });
    return this.access(tx, org, m, id);
  }
  /** Removal revokes access immediately: project memberships inside this workspace go in the same tx. */
  async removeMember(tx: Tx, org: string, m: M, id: string, memberId: string) {
    const self = memberId === m.id;
    const w = await this.access(tx, org, m, id, !self, true);
    if (w.archivedAt) throw teamError(409, "Пространство в архиве", "ARCHIVED");
    const row = await this.membership(tx, org, id, memberId);
    if (row.role === "ADMIN" && (await this.lastPrivateAdmin(tx, org, w, memberId)))
      throw teamError(409, "Нельзя удалить последнего администратора приватного пространства", "LAST_ADMIN");
    const orphan = await orphanedResponsibilities(tx, org, memberId, id);
    if (orphan.projects)
      throw teamError(409, orphanMessage({ ...orphan, workspaces: 0 }), "LAST_RESPONSIBLE");
    const projects = await tx.projectMember.deleteMany({
      where: { organizationId: org, workspaceId: id, memberId },
    });
    await tx.workspaceMember.delete({ where: { id: row.id } });
    await recordTeamChange(tx, {
      organizationId: org,
      actorMemberId: m.id,
      action: "workspace.member_removed",
      resourceType: "Workspace",
      resourceId: id,
      version: w.version,
      metadata: { memberId, self, projectMemberships: projects.count },
    });
    // The caller may have just removed their own access to a PRIVATE workspace.
    return { removed: true, workspaceId: id };
  }
}
