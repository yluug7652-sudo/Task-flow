import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { OrganizationsModule } from "../organizations/organizations.module";
import { RealtimeModule } from "../realtime/realtime.module";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";

// PHASE8: in-app notification center (read/unread/archive), preferences, realtime invalidation.
@Module({
  imports: [DatabaseModule, OrganizationsModule, RealtimeModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
})
export class NotificationsModule {}
