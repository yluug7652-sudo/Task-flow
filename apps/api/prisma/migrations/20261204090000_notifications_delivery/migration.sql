-- PHASE8 Notifications & Background Delivery. Extends the EXISTING Notification / OutboxEvent /
-- OrganizationInvitation / UserSettings model; additive and backward compatible (no data rewrite).

CREATE TYPE "ReminderSource" AS ENUM ('TASK', 'EVENT');
CREATE TYPE "ReminderStatus" AS ENUM ('SCHEDULED', 'SENT', 'CANCELED', 'SKIPPED');
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- Notification center state + channel decision snapshot + idempotency key.
ALTER TABLE "Notification"
  ADD COLUMN "archivedAt" TIMESTAMPTZ(3),
  ADD COLUMN "dedupeKey" VARCHAR(200),
  ADD COLUMN "email" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "inApp" BOOLEAN NOT NULL DEFAULT true;
-- One notification per (recipient, dedupeKey): replayed reminders/outbox events never duplicate.
CREATE UNIQUE INDEX "Notification_recipient_dedupe_key" ON "Notification" ("organizationId", "recipientId", "dedupeKey")
  WHERE "dedupeKey" IS NOT NULL;
CREATE INDEX "Notification_center_idx" ON "Notification"("organizationId", "recipientId", "inApp", "archivedAt", "createdAt" DESC, "id" DESC);

-- Invitation mail is now delivered by the outbox dispatcher; deliveryVersion fences stale events
-- (an older invitation.created after a resend never sends a second, outdated link).
ALTER TABLE "OrganizationInvitation" ADD COLUMN "deliveryVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "OrganizationInvitation" ADD CONSTRAINT "invitation_positive_delivery_version" CHECK ("deliveryVersion" > 0);

-- Outbox as a durable job queue: lease (lockedUntil + lockToken), attempts/backoff via availableAt,
-- dead-letter marker. Existing rows simply become PENDING work for the dispatcher.
ALTER TABLE "OutboxEvent"
  ADD COLUMN "deadLetteredAt" TIMESTAMPTZ(3),
  ADD COLUMN "lastAttemptAt" TIMESTAMPTZ(3),
  ADD COLUMN "lockToken" UUID,
  ADD COLUMN "lockedUntil" TIMESTAMPTZ(3);
ALTER TABLE "OutboxEvent" ADD CONSTRAINT "outbox_attempts_nonnegative" CHECK (attempts >= 0);
CREATE INDEX "OutboxEvent_dispatch_idx" ON "OutboxEvent" ("availableAt", id)
  WHERE "publishedAt" IS NULL AND "deadLetteredAt" IS NULL;
CREATE INDEX "OutboxEvent_dead_letter_idx" ON "OutboxEvent" ("organizationId", "deadLetteredAt" DESC, id)
  WHERE "deadLetteredAt" IS NOT NULL;

CREATE TABLE "ScheduledReminder" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "sourceType" "ReminderSource" NOT NULL,
    "sourceId" UUID NOT NULL,
    "originalStartAt" TIMESTAMPTZ(3) NOT NULL,
    "occurrenceStartsAt" TIMESTAMPTZ(3) NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "fireAt" TIMESTAMPTZ(3) NOT NULL,
    "leadMinutes" INTEGER NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'SCHEDULED',
    "reason" VARCHAR(50),
    "notificationId" UUID,
    "sentAt" TIMESTAMPTZ(3),
    "canceledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ScheduledReminder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reminder_lead_bounds" CHECK ("leadMinutes" >= 0 AND "leadMinutes" <= 10080),
    CONSTRAINT "reminder_state_consistent" CHECK (
      (status <> 'SENT' OR "sentAt" IS NOT NULL) AND (status <> 'CANCELED' OR "canceledAt" IS NOT NULL))
);
CREATE TABLE "NotificationDelivery" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "channel" VARCHAR(20) NOT NULL DEFAULT 'EMAIL',
    "purpose" VARCHAR(50) NOT NULL,
    "idempotencyKey" VARCHAR(200) NOT NULL,
    "notificationId" UUID,
    "invitationId" UUID,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastErrorCode" VARCHAR(100),
    "sentAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "delivery_state_consistent" CHECK ((status <> 'SENT' OR "sentAt" IS NOT NULL) AND attempts >= 0)
);

CREATE INDEX "ScheduledReminder_organizationId_status_fireAt_idx" ON "ScheduledReminder"("organizationId", "status", "fireAt");
CREATE INDEX "ScheduledReminder_organizationId_status_occurrenceStartsAt_idx" ON "ScheduledReminder"("organizationId", "status", "occurrenceStartsAt");
CREATE UNIQUE INDEX "ScheduledReminder_organizationId_id_key" ON "ScheduledReminder"("organizationId", "id");
CREATE UNIQUE INDEX "ScheduledReminder_occurrence_key" ON "ScheduledReminder"("organizationId", "recipientId", "sourceType", "sourceId", "originalStartAt");
CREATE INDEX "NotificationDelivery_organizationId_status_createdAt_idx" ON "NotificationDelivery"("organizationId", "status", "createdAt");
CREATE UNIQUE INDEX "NotificationDelivery_organizationId_id_key" ON "NotificationDelivery"("organizationId", "id");
CREATE UNIQUE INDEX "NotificationDelivery_organizationId_idempotencyKey_key" ON "NotificationDelivery"("organizationId", "idempotencyKey");

ALTER TABLE "ScheduledReminder" ADD CONSTRAINT "ScheduledReminder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ScheduledReminder" ADD CONSTRAINT "ScheduledReminder_organizationId_recipientId_fkey" FOREIGN KEY ("organizationId", "recipientId") REFERENCES "OrganizationMember"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ScheduledReminder" ADD CONSTRAINT "ScheduledReminder_organizationId_notificationId_fkey" FOREIGN KEY ("organizationId", "notificationId") REFERENCES "Notification"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_organizationId_notificationId_fkey" FOREIGN KEY ("organizationId", "notificationId") REFERENCES "Notification"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_organizationId_invitationId_fkey" FOREIGN KEY ("organizationId", "invitationId") REFERENCES "OrganizationInvitation"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Tenant isolation identical to every other tenant table (FORCE also applies to the owner role).
ALTER TABLE "ScheduledReminder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScheduledReminder" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON "ScheduledReminder" FOR ALL USING ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "NotificationDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotificationDelivery" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON "NotificationDelivery" FOR ALL USING ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Background worker scopes (set ONLY by the worker process via TenantDatabaseService.withWorkerScope,
-- never from request data, and only without an organization context):
--  * outbox-dispatcher may SELECT/UPDATE outbox rows across tenants to CLAIM them (ids + lease only);
--    every handler then runs inside a normal single-tenant context.
--  * reminder-scheduler may list live organization ids to plan each tenant separately.
-- No INSERT/DELETE is granted, and no other table becomes readable across tenants.
CREATE POLICY outbox_dispatcher_read ON "OutboxEvent" FOR SELECT USING (
  NULLIF(current_setting('app.organization_id', true), '')::uuid IS NULL
  AND current_setting('app.worker_scope', true) = 'outbox-dispatcher');
CREATE POLICY outbox_dispatcher_claim ON "OutboxEvent" FOR UPDATE USING (
  NULLIF(current_setting('app.organization_id', true), '')::uuid IS NULL
  AND current_setting('app.worker_scope', true) = 'outbox-dispatcher')
  WITH CHECK (current_setting('app.worker_scope', true) = 'outbox-dispatcher');
CREATE POLICY scheduler_directory ON "Organization" FOR SELECT USING (
  NULLIF(current_setting('app.organization_id', true), '')::uuid IS NULL
  AND current_setting('app.worker_scope', true) = 'reminder-scheduler'
  AND "deletedAt" IS NULL);
