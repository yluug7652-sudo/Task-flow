import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AuthModule } from "../auth/auth.module";
import { OrganizationsController } from "./organizations.controller";
import { OrganizationsService } from "./organizations.service";
import { InvitationsService } from "./invitations.service";
import { InvitationMailer } from "./invitation.mail";
import { TeamHttp } from "./team-http";

// PHASE7: organization overview/settings, members, invitations, ownership, audit viewer.
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [OrganizationsController],
  providers: [OrganizationsService, InvitationsService, InvitationMailer, TeamHttp],
  exports: [TeamHttp],
})
export class OrganizationsModule {}
