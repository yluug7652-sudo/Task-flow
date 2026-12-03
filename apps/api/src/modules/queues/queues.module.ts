import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { OrganizationsModule } from "../organizations/organizations.module";
import { DeliveryAdminController } from "./delivery-admin.controller";

// PHASE8 (API side): delivery health + dead-letter retry for org admins. The dispatcher and the
// reminder scheduler run in the separate worker process (src/worker.ts → WorkerModule).
@Module({
  imports: [DatabaseModule, OrganizationsModule],
  controllers: [DeliveryAdminController],
})
export class QueuesModule {}
