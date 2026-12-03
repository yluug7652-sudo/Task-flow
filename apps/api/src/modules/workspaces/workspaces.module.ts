import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { OrganizationsModule } from "../organizations/organizations.module";
import { WorkspacesController } from "./workspaces.controller";
import { WorkspacesService } from "./workspaces.service";

// PHASE7: owns Workspace + WorkspaceMember (list/create moved here from ProjectsController, same contract).
@Module({
  imports: [DatabaseModule, OrganizationsModule],
  controllers: [WorkspacesController],
  providers: [WorkspacesService],
})
export class WorkspacesModule {}
