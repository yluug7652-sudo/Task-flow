import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { environmentSchema } from "../../config/environment";
import { DatabaseModule } from "../../database/database.module";
import { CalendarService } from "../calendar/calendar.service";
import { InvitationMailer } from "../organizations/invitation.mail";
import { RealtimeService } from "../realtime/realtime.service";
import { DeliveryHandlers } from "./delivery-handlers.service";
import { OutboxDispatcher } from "./outbox-dispatcher.service";
import { ReminderScheduler } from "./reminder-scheduler.service";

/** PHASE8 background worker composition: no HTTP controllers, no auth/session surface. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: "../../.env",
      validate: (env) => environmentSchema.parse(env),
    }),
    DatabaseModule,
  ],
  providers: [CalendarService, InvitationMailer, RealtimeService, DeliveryHandlers, OutboxDispatcher, ReminderScheduler],
})
export class WorkerModule {}
