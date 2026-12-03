import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";

export type Tx = Prisma.TransactionClient;
export function fingerprint(scope: unknown) {
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex");
}
/** Keyset cursor bound to tenant/actor/filter fingerprint; tampering or reuse in another scope → 400. */
export function readCursor<T extends z.ZodRawShape>(
  raw: string | undefined,
  fp: string,
  shape: T,
) {
  if (!raw) return undefined;
  try {
    return z
      .strictObject({ ...shape, fp: z.literal(fp) })
      .parse(JSON.parse(Buffer.from(raw, "base64url").toString()));
  } catch {
    throw new BadRequestException("Недействительный курсор");
  }
}
export function page<T>(
  rows: T[],
  limit: number,
  fp: string,
  key: (row: T) => Record<string, string>,
) {
  const data = rows.slice(0, limit),
    hasMore = rows.length > limit;
  return {
    data,
    pageInfo: {
      hasMore,
      nextCursor: hasMore
        ? Buffer.from(JSON.stringify({ ...key(data.at(-1)!), fp })).toString(
            "base64url",
          )
        : null,
    },
  };
}
export const literal = (q: string) => q.replace(/[\\%_]/g, "\\$&");
/** Transaction-scoped advisory lock serializing membership/ownership changes of one organization. */
export async function lockMembers(tx: Tx, org: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('taskflow:members:' || ${org}))::text`;
}
/**
 * Responsibilities that would be orphaned if the member lost effective rights: live projects where
 * the member is the only ACTIVE non-GUEST manager, and live PRIVATE workspaces where the member is the
 * only ACTIVE workspace ADMIN (nobody else could manage them: org admins have no private bypass).
 */
export async function orphanedResponsibilities(
  tx: Tx,
  org: string,
  memberId: string,
  workspaceId?: string,
) {
  const wsFilter = workspaceId
    ? Prisma.sql`AND p."workspaceId" = ${workspaceId}::uuid`
    : Prisma.empty;
  const projects = await tx.$queryRaw<{ id: string }[]>`
    SELECT pm."projectId" AS id FROM "ProjectMember" pm
    JOIN "Project" p ON p.id = pm."projectId" AND p."organizationId" = pm."organizationId"
    JOIN "Workspace" w ON w.id = p."workspaceId" AND w."organizationId" = p."organizationId"
    WHERE pm."organizationId" = ${org}::uuid AND pm."memberId" = ${memberId}::uuid
      AND pm.role = 'MANAGER' AND p."deletedAt" IS NULL AND w."deletedAt" IS NULL ${wsFilter}
      AND NOT EXISTS (
        SELECT 1 FROM "ProjectMember" o
        JOIN "OrganizationMember" om ON om.id = o."memberId" AND om."organizationId" = o."organizationId"
        JOIN "User" u ON u.id = om."userId"
        WHERE o."organizationId" = pm."organizationId" AND o."projectId" = pm."projectId"
          AND o."memberId" <> pm."memberId" AND o.role = 'MANAGER'
          AND om.status = 'ACTIVE' AND om.role <> 'GUEST' AND u."deletedAt" IS NULL)
    LIMIT 100`;
  const wsOnly = workspaceId
    ? Prisma.sql`AND w.id = ${workspaceId}::uuid`
    : Prisma.empty;
  const workspaces = await tx.$queryRaw<{ id: string }[]>`
    SELECT w.id FROM "WorkspaceMember" wm
    JOIN "Workspace" w ON w.id = wm."workspaceId" AND w."organizationId" = wm."organizationId"
    WHERE wm."organizationId" = ${org}::uuid AND wm."memberId" = ${memberId}::uuid
      AND wm.role = 'ADMIN' AND w."deletedAt" IS NULL AND w.visibility = 'PRIVATE' ${wsOnly}
      AND NOT EXISTS (
        SELECT 1 FROM "WorkspaceMember" o
        JOIN "OrganizationMember" om ON om.id = o."memberId" AND om."organizationId" = o."organizationId"
        JOIN "User" u ON u.id = om."userId"
        WHERE o."organizationId" = wm."organizationId" AND o."workspaceId" = wm."workspaceId"
          AND o."memberId" <> wm."memberId" AND o.role = 'ADMIN'
          AND om.status = 'ACTIVE' AND om.role <> 'GUEST' AND u."deletedAt" IS NULL)
    LIMIT 100`;
  return { projects: projects.length, workspaces: workspaces.length };
}
export function orphanMessage(r: { projects: number; workspaces: number }) {
  const parts = [];
  if (r.projects) parts.push(`единственный руководитель проектов: ${r.projects}`);
  if (r.workspaces)
    parts.push(`единственный администратор приватных пространств: ${r.workspaces}`);
  return (
    "Сначала передайте ответственность — участник " + parts.join("; ") + "."
  );
}
export function maskEmail(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return (local.slice(0, 1) || "*") + "***@" + domain;
}
