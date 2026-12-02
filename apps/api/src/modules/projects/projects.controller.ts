import {
  Controller,
  All,
  Req,
  Res,
  Param,
  HttpException,
  BadRequestException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuthService } from "../auth/auth.service";
import { AuthLimiter } from "../auth/auth.limiter";
import { cookies, names, csrfCheck } from "../auth/auth.security";
import { ProjectsService } from "./projects.service";
@Controller("organizations/:organizationId")
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly auth: AuthService,
    private readonly limiter: AuthLimiter,
    private readonly config: ConfigService,
  ) {}
  @All(["projects", "projects/{*path}", "workspaces", "workspaces/{*path}"])
  async handle(
    @Param("organizationId") org: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    res.setHeader("Cache-Control", "no-store");
    const requestId = randomUUID();
    res.setHeader("X-Request-ID", requestId);
    try {
      if (!z.uuid().safeParse(org).success)
        throw new BadRequestException("Проверьте формат полей");
      const secure =
        this.config.getOrThrow<string>("AUTH_COOKIE_SECURE") === "true";
      if (req.method !== "GET")
        csrfCheck(req, secure, this.config.getOrThrow<string>("WEB_ORIGIN"));
      await this.limiter.hit(
        "projects-ip",
        req.ip ?? "unknown",
        this.config.getOrThrow<number>("AUTH_GLOBAL_IP_LIMIT"),
        60,
      );
      const principal = await this.auth.authenticate(
        cookies(req)[names(secure).session],
      );
      await this.limiter.hit("projects-user", principal.user.id, 120, 60);
      const parts = req.path.split("/").filter(Boolean).slice(2);
      const result = await this.projects.run(principal.user.id, org, (tx, m) =>
        this.projects.dispatch(
          tx,
          org,
          m,
          req.method,
          parts,
          req.body,
          req.query,
        ),
      );
      return res.status(req.method === "POST" ? 201 : 200).json(result);
    } catch (e) {
      const status = e instanceof HttpException ? e.getStatus() : 503;
      const codes: Record<number, string> = {
        400: "VALIDATION_ERROR",
        401: "UNAUTHENTICATED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        409: "CONFLICT",
        429: "RATE_LIMITED",
      };
      if (status === 429) res.setHeader("Retry-After", "60");
      return res
        .status(status)
        .json({
          error: {
            code: codes[status] ?? "INTERNAL_ERROR",
            requestId,
            message:
              e instanceof HttpException
                ? e.message
                : "Сервис проектов временно недоступен",
          },
        });
    }
  }
}
