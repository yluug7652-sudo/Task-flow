import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { z } from "zod";
import { authEnvironment } from "./modules/auth/auth.config";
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

const environmentSchema = authEnvironment
  .extend({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    API_HOST: z.string().default("127.0.0.1"),
    WEB_ORIGIN: z.string().url(),
  })
  .superRefine((env, ctx) => {
    if (new URL(env.WEB_ORIGIN).origin !== env.WEB_ORIGIN)
      ctx.addIssue({
        code: "custom",
        message:
          "WEB_ORIGIN must be an exact origin without trailing slash/path",
      });
    if (
      env.NODE_ENV === "production" &&
      (env.AUTH_COOKIE_SECURE !== "true" ||
        !env.WEB_ORIGIN.startsWith("https://"))
    )
      ctx.addIssue({
        code: "custom",
        message: "Production requires HTTPS origin and Secure cookies",
      });
  });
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
