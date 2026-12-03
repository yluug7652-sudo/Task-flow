import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { environmentSchema } from "./config/environment";
import { HealthModule } from "./health.module";
import { DatabaseModule } from "./database/database.module";
import { AuthModule } from "./modules/auth/auth.module";
import { OrganizationsModule } from "./modules/organizations/organizations.module";
import { WorkspacesModule } from "./modules/workspaces/workspaces.module";
import { ProjectsModule } from "./modules/projects/projects.module";
import { TasksModule } from "./modules/tasks/tasks.module";
import { CalendarModule } from "./modules/calendar/calendar.module";
import { GoalsModule } from "./modules/goals/goals.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { AnalyticsModule } from "./modules/analytics/analytics.module";
import { BillingModule } from "./modules/billing/billing.module";
import { AdminModule } from "./modules/admin/admin.module";
import { AiModule } from "./modules/ai/ai.module";
import { IntegrationsModule } from "./modules/integrations/integrations.module";
import { AuditModule } from "./modules/audit/audit.module";
import { RealtimeModule } from "./modules/realtime/realtime.module";
import { QueuesModule } from "./modules/queues/queues.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: "../../.env",
      validate: (env) => environmentSchema.parse(env),
    }),
    HealthModule,
    DatabaseModule,
    AuthModule,
    OrganizationsModule,
    WorkspacesModule,
    ProjectsModule,
    TasksModule,
    CalendarModule,
    GoalsModule,
    NotificationsModule,
    AnalyticsModule,
    BillingModule,
    AdminModule,
    AiModule,
    IntegrationsModule,
    AuditModule,
    RealtimeModule,
    QueuesModule,
  ],
})
export class AppModule {}
