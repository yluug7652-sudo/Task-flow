import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { OrganizationsModule } from "../organizations/organizations.module";
import { TasksModule } from "../tasks/tasks.module";
import { ProjectsModule } from "../projects/projects.module";
import { CalendarModule } from "../calendar/calendar.module";
import { AiController } from "./ai.controller";
import { AiService } from "./ai.service";
import { AiApplyService } from "./ai-apply.service";
import { AiUsageService } from "./ai-usage.service";

// PHASE9 TASKFLOW AI: provider adapter, tenant-scoped context, quotas/usage, confirmation-gated apply.
@Module({
  imports: [DatabaseModule, OrganizationsModule, TasksModule, ProjectsModule, CalendarModule],
  controllers: [AiController],
  providers: [AiService, AiApplyService, AiUsageService],
})
export class AiModule {}
