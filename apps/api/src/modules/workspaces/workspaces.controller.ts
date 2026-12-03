import { Controller, All, Req, Res, NotFoundException } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { TeamHttp, parseInput } from "../organizations/team-http";
import { WorkspacesService } from "./workspaces.service";

@Controller("organizations/:organizationId")
export class WorkspacesController {
  constructor(
    private readonly http: TeamHttp,
    private readonly workspaces: WorkspacesService,
  ) {}
  @All(["workspaces", "workspaces/{*path}"])
  handle(@Req() req: Request, @Res() res: Response) {
    return this.http.handle(req, res, "workspaces", async ({ principal }) => {
      const [, org, , id, kind, memberId, ...rest] = req.path.split("/").filter(Boolean);
      if (rest.length) throw new NotFoundException();
      parseInput(z.uuid(), org);
      const route = [id ? ":id" : "", kind ?? "", memberId ? ":member" : ""].filter(Boolean).join("/");
      const s = this.workspaces;
      const run = (work: Parameters<WorkspacesService["run"]>[2]) =>
        s.run(principal.user.id, org!, work);
      switch (`${req.method} ${route}`) {
        case "GET ":
          return { body: await run((tx, m) => s.list(tx, org!, m, req.query)) };
        case "POST ":
          return { body: await run((tx, m) => s.create(tx, org!, m, req.body)) };
        case "GET :id":
          return { body: await run((tx, m) => s.detail(tx, org!, m, id!)) };
        case "PATCH :id":
          return { body: await run((tx, m) => s.update(tx, org!, m, id!, req.body)) };
        case "POST :id/archive":
          return { status: 200, body: await run((tx, m) => s.archive(tx, org!, m, id!, req.body, true)) };
        case "POST :id/unarchive":
          return { status: 200, body: await run((tx, m) => s.archive(tx, org!, m, id!, req.body, false)) };
        case "GET :id/members":
          return { body: await run((tx, m) => s.members(tx, org!, m, id!, req.query)) };
        case "GET :id/candidates":
          return { body: await run((tx, m) => s.candidates(tx, org!, m, id!, req.query)) };
        case "POST :id/members":
          return { body: await run((tx, m) => s.addMember(tx, org!, m, id!, req.body)) };
        case "PATCH :id/members/:member":
          return { body: await run((tx, m) => s.updateMember(tx, org!, m, id!, memberId!, req.body)) };
        case "DELETE :id/members/:member":
          return { body: await run((tx, m) => s.removeMember(tx, org!, m, id!, memberId!)) };
        default:
          throw new NotFoundException();
      }
    });
  }
}
