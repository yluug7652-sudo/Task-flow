import { Controller, All, Req, Res, NotFoundException } from "@nestjs/common";
import type { Request, Response } from "express";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { TeamHttp, parseInput } from "./team-http";
import { OrganizationsService } from "./organizations.service";
import { InvitationsService } from "./invitations.service";
import type { Tx } from "./team-shared";
import type { AuthorizedMembership } from "../../database/tenant-database.service";

const serializeMembers = true;
@Controller()
export class OrganizationsController {
  constructor(
    private readonly http: TeamHttp,
    private readonly orgs: OrganizationsService,
    private readonly invitations: InvitationsService,
    private readonly config: ConfigService,
  ) {}

  @All([
    "organizations",
    "organizations/:organizationId",
    "organizations/:organizationId/members",
    "organizations/:organizationId/members/{*path}",
    "organizations/:organizationId/invitations",
    "organizations/:organizationId/invitations/{*path}",
    "organizations/:organizationId/leave",
    "organizations/:organizationId/ownership-transfer",
    "organizations/:organizationId/audit",
    "organizations/:organizationId/notifications",
  ])
  organization(@Req() req: Request, @Res() res: Response) {
    return this.http.handle(req, res, "team", async ({ principal, limiter }) => {
      const user = principal.user.id;
      const [, org, kind, id, action, ...rest] = req.path.split("/").filter(Boolean);
      const method = req.method;
      if (rest.length) throw new NotFoundException();
      if (!org) {
        if (method !== "POST") throw new NotFoundException();
        await limiter.hit("org-create", user, 5, 3600);
        return { body: await this.orgs.create(user, req.body) };
      }
      parseInput(z.uuid(), org);
      const run = (
        work: (tx: Tx, m: AuthorizedMembership) => Promise<unknown>,
        serialize = false,
      ) => this.orgs.run(user, org, work, serialize);
      const route = [kind ?? "", id ? ":id" : "", action ?? ""].filter(Boolean).join("/");
      switch (`${method} ${route}`) {
        case "GET ":
          return { body: await run((tx, m) => this.orgs.overview(tx, org, m)) };
        case "PATCH ":
          return { body: await run((tx, m) => this.orgs.updateSettings(tx, org, m, req.body)) };
        case "GET members":
          return { body: await run((tx, m) => this.orgs.listMembers(tx, org, m, req.query)) };
        case "GET members/:id":
          return { body: await run((tx, m) => this.orgs.memberProfile(tx, org, m, id!)) };
        case "PATCH members/:id":
          return { body: await run((tx, m) => this.orgs.changeRole(tx, org, m, id!, req.body), serializeMembers) };
        case "POST members/:id/deactivate":
          return { status: 200, body: await run((tx, m) => this.orgs.setStatus(tx, org, m, id!, "SUSPENDED", req.body), serializeMembers) };
        case "POST members/:id/reactivate":
          return { status: 200, body: await run((tx, m) => this.orgs.setStatus(tx, org, m, id!, "ACTIVE", req.body), serializeMembers) };
        case "DELETE members/:id":
          return { body: await run((tx, m) => this.orgs.remove(tx, org, m, id!, req.body), serializeMembers) };
        case "POST leave":
          return { status: 200, body: await run((tx, m) => this.orgs.leave(tx, org, m, req.body), serializeMembers) };
        case "POST ownership-transfer":
          return { status: 200, body: await run((tx, m) => this.orgs.transferOwnership(tx, org, m, req.body), serializeMembers) };
        case "GET audit":
          return { body: await run((tx, m) => this.orgs.audit(tx, org, m, req.query)) };
        case "GET notifications":
          return { body: await run((tx, m) => this.orgs.notifications(tx, org, m)) };
        case "GET invitations":
          return { body: await run((tx, m) => this.invitations.list(tx, org, m, req.query)) };
        case "POST invitations": {
          await limiter.hit("invite-actor", user, 20, 3600);
          await limiter.hit("invite-org", org, 100, 86400);
          const created = await this.orgs.run(user, org, (tx, m) =>
            this.invitations.create(tx, org, m, req.body),
          );
          return { body: await this.invitations.deliver(user, org, "invitation", created) };
        }
        case "POST invitations/:id/resend": {
          parseInput(z.uuid(), id);
          await limiter.hit("invite-resend", id!, 3, 3600);
          const renewed = await this.orgs.run(user, org, (tx, m) =>
            this.invitations.resend(tx, org, m, id!),
          );
          return { status: 200, body: await this.invitations.deliver(user, org, "invitation-resend", renewed) };
        }
        case "POST invitations/:id/revoke": {
          const revoked = await this.orgs.run(user, org, (tx, m) =>
            this.invitations.revoke(tx, org, m, id!),
          );
          const sent = await this.invitations.notifyRevoked(
            revoked.invitation.email,
            revoked.mail.organizationName,
          );
          return { status: 200, body: { status: "REVOKED", id: revoked.invitation.id, noticeSent: sent } };
        }
        default:
          throw new NotFoundException();
      }
    });
  }

  @All(["invitations", "invitations/{*path}"])
  invitee(@Req() req: Request, @Res() res: Response) {
    return this.http.handle(req, res, "invitee", async ({ principal, limiter, ip }) => {
      const user = principal.user.id;
      const parts = req.path.split("/").filter(Boolean).slice(1);
      const route = `${req.method} ${parts.join("/")}`;
      if (route === "GET ") return { body: await this.invitations.inbox(user) };
      // Token-bearing endpoints: brute force bounded per IP and per user (256-bit tokens regardless).
      await limiter.hit("invite-token-ip", ip, this.config.getOrThrow<number>("INVITATION_TOKEN_IP_LIMIT"), 60);
      await limiter.hit("invite-token-user", user, 10, 60);
      if (route === "POST preview")
        return { status: 200, body: await this.invitations.preview(user, req.body) };
      if (route === "POST accept")
        return { status: 200, body: await this.invitations.respond(user, req.body, "accept") };
      if (route === "POST decline")
        return { status: 200, body: await this.invitations.respond(user, req.body, "decline") };
      throw new NotFoundException();
    });
  }
}
