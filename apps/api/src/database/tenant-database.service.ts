import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { tenantContextSchema, type TenantContext, type OrganizationRole } from '@taskflow/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma.service';

export type AuthorizedMembership = { id: string; role: OrganizationRole };

@Injectable()
export class TenantDatabaseService {
  constructor(private readonly prisma: PrismaService) {}

  // INTERNAL ONLY: userId must come from a verified server-side session, never request JSON.
  async withOrganization<T>(
    input: TenantContext,
    work: (tx: Prisma.TransactionClient, membership: AuthorizedMembership) => Promise<T>,
    options: { serializeMembers?: boolean } = {},
  ): Promise<T> {
    const { organizationId, userId } = tenantContextSchema.parse(input);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id', ${organizationId}, true),
        set_config('app.user_id', ${userId}, true)`;
      // PHASE7: membership/ownership mutations take the per-organization advisory lock BEFORE the
      // FOR SHARE membership gate, so two admins acting on each other cannot deadlock.
      if (options.serializeMembers)
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('taskflow:members:' || ${organizationId}))::text`;
      const memberships = await tx.$queryRaw<AuthorizedMembership[]>`
        SELECT m.id, m.role FROM "OrganizationMember" m
        JOIN "Organization" o ON o.id = m."organizationId"
        JOIN "User" u ON u.id = m."userId"
        WHERE m."organizationId" = ${organizationId}::uuid
          AND m."userId" = ${userId}::uuid AND m.status = 'ACTIVE'
          AND o."deletedAt" IS NULL AND u."deletedAt" IS NULL
        FOR SHARE OF m, o, u`;
      const membership = memberships[0];
      if (!membership) throw new ForbiddenException('Organization access denied');
      return work(tx, membership);
    }, { maxWait: 5000, timeout: 10000 });
  }

  /**
   * PHASE7 invitee scope. INTERNAL ONLY, used exclusively by InvitationsService for a verified user who
   * is NOT (yet) an active member. organizationId === null → own invitee directory (RLS invitee_directory
   * shows only PENDING rows addressed to the user's own verified email). With organizationId the callback
   * MUST restrict itself to a single invitation matched by token hash or by id + the verified email,
   * and to the membership row of this same user. It never grants general tenant reads.
   */
  async withInvitee<T>(
    input: { userId: string; organizationId: string | null },
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const userId = z.uuid().parse(input.userId);
    const organizationId = input.organizationId === null ? '' : z.uuid().parse(input.organizationId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id', ${organizationId}, true),
        set_config('app.user_id', ${userId}, true)`;
      return work(tx);
    }, { maxWait: 5000, timeout: 10000 });
  }

  /**
   * PHASE7 organization bootstrap for an authenticated user (same atomic pattern as registration):
   * the server pre-generates the organization UUID; no client-supplied tenant id is ever used.
   */
  async withNewOrganization<T>(
    input: { userId: string; organizationId: string },
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const { organizationId, userId } = tenantContextSchema.parse(input);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id', ${organizationId}, true),
        set_config('app.user_id', ${userId}, true)`;
      return work(tx);
    }, { maxWait: 5000, timeout: 10000 });
  }

  /** Own-membership directory without organization context (RLS own_membership_directory). */
  async withUserDirectory<T>(
    userId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const id = z.uuid().parse(userId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.user_id', ${id}, true)`;
      return work(tx);
    });
  }

  /**
   * PHASE8 background worker, single tenant. INTERNAL ONLY (worker process): the organization id comes
   * from a claimed outbox row / scheduler directory, never from request data. No membership gate:
   * handlers must re-check recipient membership/ACL themselves (they do, at send time).
   */
  async withWorkerTenant<T>(
    organizationId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
    options: { timeout?: number } = {},
  ): Promise<T> {
    const org = z.uuid().parse(organizationId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id', ${org}, true),
        set_config('app.user_id', '', true), set_config('app.worker_scope', '', true)`;
      return work(tx);
    }, { maxWait: 5000, timeout: options.timeout ?? 15000 });
  }

  /**
   * PHASE8 cross-tenant worker scope WITHOUT organization context. RLS grants exactly: claim
   * (SELECT/UPDATE) of OutboxEvent rows for 'outbox-dispatcher', live Organization ids for
   * 'reminder-scheduler'. Everything else stays invisible (no tenant context).
   */
  async withWorkerScope<T>(
    scope: "outbox-dispatcher" | "reminder-scheduler",
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id', '', true),
        set_config('app.user_id', '', true), set_config('app.worker_scope', ${scope}, true)`;
      return work(tx);
    }, { maxWait: 5000, timeout: 10000 });
  }
}
