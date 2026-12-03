import { All, Controller, NotFoundException, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { TeamHttp, parseInput } from "../organizations/team-http";
import { RealtimeService } from "../realtime/realtime.service";
import { NotificationsService } from "./notifications.service";

const ops = ["read", "unread", "archive", "restore"] as const;
@Controller()
export class NotificationsController {
  constructor(
    private readonly http: TeamHttp,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}
  @All(["organizations/:organizationId/notifications", "organizations/:organizationId/notifications/{*path}"])
  center(@Req() req: Request, @Res() res: Response) {
    return this.http.handle(req, res, "notifications", async ({ principal, limiter }) => {
      const user = principal.user.id;
      const [, org, , id, action, ...rest] = req.path.split("/").filter(Boolean);
      if (rest.length) throw new NotFoundException();
      parseInput(z.uuid(), org);
      const run = <T>(work: Parameters<NotificationsService["run"]>[2]) =>
        this.notifications.run(user, org!, work) as Promise<T>;
      const changed = () =>
        void this.realtime.publish(user, {
          type: "notification.updated",
          organizationId: org!,
          occurredAt: new Date().toISOString(),
        });
      if (req.method === "GET" && !id) return { body: await run((tx, m) => this.notifications.list(tx, org!, m, req.query)) };
      if (req.method === "GET" && id === "unread-count" && !action)
        return { body: await run((tx, m) => this.notifications.unreadCount(tx, org!, m)) };
      if (req.method === "POST" && id === "read-all" && !action) {
        await limiter.hit("notifications-read-all", user, 30, 60);
        const body = await run((tx, m) => this.notifications.readAll(tx, org!, m, req.body));
        changed();
        return { status: 200, body };
      }
      if (req.method === "POST" && id && action && (ops as readonly string[]).includes(action)) {
        const body = await run((tx, m) => this.notifications.mark(tx, org!, m, id, action as (typeof ops)[number]));
        changed();
        return { status: 200, body };
      }
      throw new NotFoundException();
    });
  }
  @All("notification-preferences")
  preferences(@Req() req: Request, @Res() res: Response) {
    return this.http.handle(req, res, "notifications", async ({ principal, limiter }) => {
      const user = principal.user.id;
      if (req.method === "GET") return { body: await this.notifications.preferences(user) };
      if (req.method === "PATCH") {
        await limiter.hit("notification-preferences", user, 30, 3600);
        return { status: 200, body: await this.notifications.updatePreferences(user, req.body) };
      }
      throw new NotFoundException();
    });
  }
}
