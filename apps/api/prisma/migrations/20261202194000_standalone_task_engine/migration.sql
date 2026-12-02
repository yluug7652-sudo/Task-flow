-- Standalone organizational tasks precede project management (PHASE5).
ALTER TABLE "Task" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "Tag" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "TaskTag" ALTER COLUMN "projectId" DROP NOT NULL;
-- Nullable project scope must never bypass the tenant FK.
ALTER TABLE "TaskTag" ADD CONSTRAINT "tasktag_tenant_task"
  FOREIGN KEY ("organizationId","taskId") REFERENCES "Task"("organizationId","id") ON DELETE RESTRICT;
ALTER TABLE "TaskTag" ADD CONSTRAINT "tasktag_tenant_tag"
  FOREIGN KEY ("organizationId","tagId") REFERENCES "Tag"("organizationId","id") ON DELETE RESTRICT;
CREATE UNIQUE INDEX "tag_standalone_name" ON "Tag" ("organizationId",lower(name)) WHERE "projectId" IS NULL;
CREATE INDEX "task_standalone_created" ON "Task" ("organizationId","createdAt" DESC,id DESC)
  WHERE "projectId" IS NULL AND "deletedAt" IS NULL;
CREATE INDEX "task_standalone_due" ON "Task" ("organizationId","dueAt",id)
  WHERE "projectId" IS NULL AND "deletedAt" IS NULL;
