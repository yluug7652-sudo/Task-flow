import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { tenantContextSchema, type TenantContext, type OrganizationRole } from '@taskflow/shared';
import { PrismaService } from '../prisma.service';

export type AuthorizedMembership = { id: string; role: OrganizationRole };

@Injectable()
export class TenantDatabaseService {
  constructor(private readonly prisma: PrismaService) {}

  // INTERNAL ONLY: userId must come from a verified server-side session, never request JSON.
  async withOrganization<T>(
    input: TenantContext,
    work: (tx: Prisma.TransactionClient, membership: AuthorizedMembership) => Promise<T>,
  ): Promise<T> {
    const { organizationId, userId } = tenantContextSchema.parse(input);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id', ${organizationId}, true),
        set_config('app.user_id', ${userId}, true)`;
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
}
