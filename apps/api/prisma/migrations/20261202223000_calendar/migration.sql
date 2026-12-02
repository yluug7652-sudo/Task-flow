-- Virtual occurrences, no reminder scheduler or generated Task rows.
ALTER TABLE "Task" ADD COLUMN "calendarTimeZone" VARCHAR(100) NOT NULL DEFAULT 'UTC';
CREATE TABLE "CalendarException" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "eventId" UUID,
  "taskId" UUID,
  "originalStartAt" TIMESTAMPTZ(3) NOT NULL,
  "canceled" BOOLEAN NOT NULL DEFAULT false,
  "startsAt" TIMESTAMPTZ(3) NOT NULL,
  "endsAt" TIMESTAMPTZ(3) NOT NULL,
  "title" VARCHAR(300),
  "description" TEXT,
  "allDay" BOOLEAN,
  "status" "TaskStatus",
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CalendarException_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "calendar_exception_one_source" CHECK (("eventId" IS NULL) <> ("taskId" IS NULL)),
  CONSTRAINT "calendar_exception_positive_range" CHECK ("endsAt" > "startsAt"),
  CONSTRAINT "calendar_exception_task_fields" CHECK ("taskId" IS NULL OR ("allDay" IS NOT TRUE)),
  CONSTRAINT "calendar_exception_event_fields" CHECK ("eventId" IS NULL OR "status" IS NULL),
  CONSTRAINT "CalendarException_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "CalendarException_event_fkey" FOREIGN KEY ("organizationId","eventId") REFERENCES "CalendarEvent"("organizationId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "CalendarException_task_fkey" FOREIGN KEY ("organizationId","taskId") REFERENCES "Task"("organizationId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "CalendarException_org_event_original_key" ON "CalendarException" ("organizationId","eventId","originalStartAt");
CREATE UNIQUE INDEX "CalendarException_org_task_original_key" ON "CalendarException" ("organizationId","taskId","originalStartAt");
CREATE INDEX "CalendarException_org_range_idx" ON "CalendarException" ("organizationId","startsAt","endsAt");
CREATE INDEX "CalendarEvent_calendar_range_idx" ON "CalendarEvent" ("organizationId","deletedAt","startsAt","endsAt");
CREATE INDEX "Task_calendar_deadline_idx" ON "Task" ("organizationId","dueAt") WHERE "deletedAt" IS NULL AND "dueAt" IS NOT NULL;
ALTER TABLE "CalendarException" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CalendarException" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON "CalendarException" FOR ALL
USING ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
WITH CHECK ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
