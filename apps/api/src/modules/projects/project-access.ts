import {
  ForbiddenException,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthorizedMembership } from "../../database/tenant-database.service";
export type Tx = Prisma.TransactionClient;
export function projectScope(
  org: string,
  m: AuthorizedMembership,
): Prisma.ProjectWhereInput {
  return {
    organizationId: org,
    deletedAt: null,
    workspace: {
      deletedAt: null,
      OR: [
        { visibility: "ORGANIZATION" },
        { workspaceMemberRows: { some: { memberId: m.id } } },
      ],
    },
    OR: [
      { visibility: "ORGANIZATION" },
      { projectMemberRows: { some: { memberId: m.id } } },
    ],
  };
}
export async function accessProject(
  tx: Tx,
  org: string,
  m: AuthorizedMembership,
  id: string,
  write = false,
  manager = false,
  version?: number,
) {
  if (write)
    await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${id}::uuid AND "organizationId"=${org}::uuid FOR UPDATE`;
  const p = await tx.project.findFirst({
    where: { ...projectScope(org, m), id },
    include: {
      projectMemberRows: { where: { memberId: m.id }, take: 1 },
      workspace: { select: { archivedAt: true } },
    },
  });
  if (!p) throw new NotFoundException("Проект не найден");
  const role =
    m.role === "GUEST" ? "VIEWER" : (p.projectMemberRows[0]?.role ?? "VIEWER");
  if (write && (role === "VIEWER" || (manager && role !== "MANAGER")))
    throw new ForbiddenException("Недостаточно прав");
  // PHASE7: archived workspace makes all of its projects read-only (including manager settings).
  if (write && p.workspace.archivedAt)
    throw new ConflictException("Пространство в архиве");
  if (write && p.archivedAt && !manager)
    throw new ConflictException("Проект в архиве");
  if (version !== undefined && p.version !== version)
    throw new ConflictException("Доска изменилась. Обновите данные.");
  const { workspace: _workspace, ...project } = p;
  void _workspace;
  return { ...project, role };
}
