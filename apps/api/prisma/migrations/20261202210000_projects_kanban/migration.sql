-- ProjectColumn is the canonical status mapping for the single board per project.
ALTER TABLE "ProjectColumn" ADD COLUMN "status" "TaskStatus" NOT NULL DEFAULT 'TODO';
CREATE INDEX "Task_project_board_order_idx" ON "Task" ("organizationId", "projectId", "position", "id") WHERE "deletedAt" IS NULL;
CREATE INDEX "Project_acl_list_idx" ON "Project" ("organizationId", "id") WHERE "deletedAt" IS NULL;
CREATE INDEX "AuditLog_project_activity_idx" ON "AuditLog" ("organizationId", "resourceId", "id");
CREATE INDEX "TaskDependency_graph_idx" ON "TaskDependency" ("organizationId", "projectId", "taskId");
