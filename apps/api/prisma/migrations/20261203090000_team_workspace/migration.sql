-- PHASE7 Team Workspace. Extends the EXISTING invitation/membership/workspace model;
-- no parallel invitation, membership or role tables are introduced.

-- Membership lifecycle: REMOVED keeps the row (FK history: tasks, comments, audit actor) while
-- revoking all tenant access through the existing ACTIVE-only TenantDatabaseService gate.
-- The new enum value is not used anywhere else in this migration (PostgreSQL enum rule).
ALTER TYPE "MemberStatus" ADD VALUE IF NOT EXISTS 'REMOVED';

CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED');
CREATE TYPE "InvitationDelivery" AS ENUM ('PENDING', 'SENT', 'FAILED');

ALTER TABLE "Organization" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Organization" ADD CONSTRAINT "organization_positive_version" CHECK (version > 0);

ALTER TABLE "OrganizationMember"
  ADD COLUMN "joinedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "statusChangedAt" TIMESTAMPTZ(3);

ALTER TABLE "Workspace"
  ADD COLUMN "archivedAt" TIMESTAMPTZ(3),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Workspace" ADD CONSTRAINT "workspace_positive_version" CHECK (version > 0);

ALTER TABLE "OrganizationInvitation"
  ADD COLUMN "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "declinedAt" TIMESTAMPTZ(3),
  ADD COLUMN "expiredAt" TIMESTAMPTZ(3),
  ADD COLUMN "acceptedMemberId" UUID,
  ADD COLUMN "lastSentAt" TIMESTAMPTZ(3),
  ADD COLUMN "sendCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "deliveryStatus" "InvitationDelivery" NOT NULL DEFAULT 'PENDING';

-- Backfill legacy rows. FORCE RLS also applies to the owning migrator role, so it is lifted
-- only for these deterministic, tenant-preserving UPDATEs and restored immediately.
ALTER TABLE "OrganizationMember" NO FORCE ROW LEVEL SECURITY;
UPDATE "OrganizationMember" SET "joinedAt" = "createdAt";
ALTER TABLE "OrganizationMember" FORCE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationInvitation" NO FORCE ROW LEVEL SECURITY;
UPDATE "OrganizationInvitation" SET status = 'ACCEPTED' WHERE "acceptedAt" IS NOT NULL;
UPDATE "OrganizationInvitation" SET status = 'REVOKED' WHERE "acceptedAt" IS NULL AND "revokedAt" IS NOT NULL;
UPDATE "OrganizationInvitation" i SET status = 'EXPIRED', "expiredAt" = CURRENT_TIMESTAMP
  WHERE i.status = 'PENDING' AND EXISTS (
    SELECT 1 FROM "OrganizationInvitation" n WHERE n."organizationId" = i."organizationId"
      AND n.email = i.email AND n.status = 'PENDING' AND (n."createdAt", n.id) > (i."createdAt", i.id));
ALTER TABLE "OrganizationInvitation" FORCE ROW LEVEL SECURITY;

ALTER TABLE "OrganizationInvitation"
  ADD CONSTRAINT "OrganizationInvitation_acceptedMember_fkey"
  FOREIGN KEY ("organizationId", "acceptedMemberId") REFERENCES "OrganizationMember"("organizationId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "OrganizationInvitation" ADD CONSTRAINT "invitation_state_consistent" CHECK (
  (status <> 'ACCEPTED' OR "acceptedAt" IS NOT NULL)
  AND (status <> 'REVOKED' OR "revokedAt" IS NOT NULL)
  AND (status <> 'DECLINED' OR "declinedAt" IS NOT NULL)
  AND (status <> 'EXPIRED' OR "expiredAt" IS NOT NULL)
  AND "sendCount" >= 0
  AND "expiresAt" > "createdAt");

-- Database-level guarantee against duplicate-invitation races: one PENDING row per normalized email.
CREATE UNIQUE INDEX "OrganizationInvitation_one_pending_email" ON "OrganizationInvitation" ("organizationId", email)
  WHERE status = 'PENDING';
CREATE INDEX "OrganizationInvitation_org_status_idx" ON "OrganizationInvitation" ("organizationId", status, id);
CREATE INDEX "OrganizationMember_org_status_idx" ON "OrganizationMember" ("organizationId", status, id);
CREATE INDEX "Workspace_org_live_idx" ON "Workspace" ("organizationId", id) WHERE "deletedAt" IS NULL;

-- Invitee directory: without organization context a verified user can read ONLY pending invitation
-- rows addressed to that user's own verified email (app.user_id is set by the server from the session).
CREATE POLICY invitee_directory ON "OrganizationInvitation" FOR SELECT USING (
  NULLIF(current_setting('app.organization_id', true), '')::uuid IS NULL
  AND status = 'PENDING'
  AND EXISTS (
    SELECT 1 FROM "User" u
    WHERE u.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND u.email = "OrganizationInvitation".email
      AND u."emailVerifiedAt" IS NOT NULL AND u."deletedAt" IS NULL));
