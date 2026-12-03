import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";

/**
 * PHASE7 shared helper over the EXISTING append-only AuditLog + OutboxEvent (same transaction as the
 * change, so both commit or neither does). Metadata must be content-free: never emails, tokens,
 * passwords, cookies or names. PHASE8: outbox rows are dispatched by the worker (modules/queues).
 */
export type AuditMetadata = Record<string, string | number | boolean | null | string[]>;
export const auditActions = [
  "organization.created",
  "organization.settings_updated",
  "invitation.created",
  "invitation.resent",
  "invitation.revoked",
  "invitation.accepted",
  "invitation.declined",
  "invitation.expired",
  "member.role_changed",
  "member.deactivated",
  "member.reactivated",
  "member.removed",
  "member.left",
  "ownership.transferred",
  "workspace.created",
  "workspace.updated",
  "workspace.archived",
  "workspace.unarchived",
  "workspace.member_added",
  "workspace.member_role_changed",
  "workspace.member_removed",
  "outbox.retried",
] as const;
export type TeamAuditAction = (typeof auditActions)[number];
const forbiddenKeys = /email|token|password|secret|cookie|name|link/i;
export async function recordTeamChange(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    actorMemberId: string | null;
    action: TeamAuditAction;
    resourceType: "Organization" | "OrganizationInvitation" | "OrganizationMember" | "Workspace" | "OutboxEvent";
    resourceId: string;
    version?: number;
    metadata?: AuditMetadata;
    requestId?: string;
  },
) {
  const metadata = input.metadata ?? {};
  for (const key of Object.keys(metadata))
    if (forbiddenKeys.test(key)) throw new Error("Unsafe audit metadata key");
  await tx.auditLog.create({
    data: {
      organizationId: input.organizationId,
      actorMemberId: input.actorMemberId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      requestId: input.requestId ?? randomUUID(),
      metadata,
    },
  });
  await tx.outboxEvent.create({
    data: {
      organizationId: input.organizationId,
      eventType: input.action,
      resourceId: input.resourceId,
      resourceVersion: input.version ?? 1,
      payload: { resourceType: input.resourceType },
    },
  });
}
