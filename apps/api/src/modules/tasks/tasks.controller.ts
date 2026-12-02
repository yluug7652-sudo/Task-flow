import {
  Controller,
  All,
  Req,
  Res,
  Param,
  HttpException,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  taskEngineCreateSchema,
  taskEngineUpdateSchema,
  taskEngineQuerySchema,
  taskEngineVersionSchema,
  taskEngineChildQuerySchema,
  taskEngineSubtaskSchema,
  taskEngineSubtaskUpdateSchema,
  taskEngineCommentSchema,
  taskEngineTagSchema,
} from "@taskflow/shared";
import { AuthService } from "../auth/auth.service";
import { AuthLimiter } from "../auth/auth.limiter";
import { cookies, names, csrfCheck } from "../auth/auth.security";
import { TasksService } from "./tasks.service";
@Controller("organizations/:organizationId/tasks")
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly auth: AuthService,
    private readonly limiter: AuthLimiter,
    private readonly config: ConfigService,
  ) {}
  @All(["", "{*path}"])
  async handle(
    @Param("organizationId") organizationId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    res.setHeader("Cache-Control", "no-store");
    const requestId = randomUUID();
    res.setHeader("X-Request-ID", requestId);
    const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
      const result = schema.safeParse(value);
      if (!result.success)
        throw new BadRequestException("Проверьте формат полей");
      return result.data;
    };
    try {
      parse(z.uuid(), organizationId);
      const secure =
        this.config.getOrThrow<string>("AUTH_COOKIE_SECURE") === "true";
      if (req.method !== "GET")
        csrfCheck(req, secure, this.config.getOrThrow<string>("WEB_ORIGIN"));
      await this.limiter.hit(
        "tasks-ip",
        req.ip ?? "unknown",
        this.config.getOrThrow<number>("AUTH_GLOBAL_IP_LIMIT"),
        60,
      );
      const principal = await this.auth.authenticate(
        cookies(req)[names(secure).session],
      );
      await this.limiter.hit("tasks-user", principal.user.id, 120, 60);
      const suffix = req.path.split("/tasks")[1] ?? "";
      const parts = suffix.split("/").filter(Boolean);
      if (parts.length > 3) throw new NotFoundException("Маршрут не найден");
      const [id, kind, childId] = parts;
      if (id) parse(z.uuid(), id);
      if (childId) parse(z.uuid(), childId);
      const method = req.method;
      const result = await this.tasks.run(
        principal.user.id,
        organizationId,
        async (tx, m) => {
          if (!id && method === "GET")
            return this.tasks.list(
              tx,
              organizationId,
              parse(taskEngineQuerySchema, req.query),
            );
          if (!id && method === "POST")
            return this.tasks.create(
              tx,
              organizationId,
              m,
              parse(taskEngineCreateSchema, req.body),
            );
          if (!id) throw new NotFoundException("Маршрут не найден");
          if (!kind && method === "GET")
            return this.tasks.detail(tx, organizationId, id);
          if (!kind && method === "PATCH") {
            const data = parse(taskEngineUpdateSchema, req.body);
            return this.tasks.mutate(
              tx,
              organizationId,
              m,
              id,
              data.version,
              "update",
              data,
            );
          }
          if (!kind && method === "DELETE") {
            const data = parse(taskEngineVersionSchema, req.body);
            return this.tasks.mutate(
              tx,
              organizationId,
              m,
              id,
              data.version,
              "delete",
              data,
            );
          }
          if (
            kind &&
            ["subtasks", "comments"].includes(kind) &&
            !childId &&
            method === "GET"
          )
            return this.tasks.children(
              tx,
              organizationId,
              id,
              kind as "subtasks" | "comments",
              parse(taskEngineChildQuerySchema, req.query),
            );
          if (kind && ["subtasks", "comments", "tags"].includes(kind)) {
            const op =
              !childId && method === "POST"
                ? "create"
                : childId && method === "PATCH" && kind !== "tags"
                  ? "update"
                  : childId && method === "DELETE"
                    ? "delete"
                    : null;
            if (!op) throw new NotFoundException("Маршрут не найден");
            const schema =
              op === "delete"
                ? taskEngineVersionSchema
                : kind === "subtasks"
                  ? op === "create"
                    ? taskEngineSubtaskSchema
                    : taskEngineSubtaskUpdateSchema
                  : kind === "comments"
                    ? taskEngineCommentSchema
                    : taskEngineTagSchema;
            const data = parse(
              schema as z.ZodType<
                Record<string, unknown> & { version: number }
              >,
              req.body,
            );
            return this.tasks.mutate(
              tx,
              organizationId,
              m,
              id,
              data.version,
              kind + "." + op,
              data,
              childId,
            );
          }
          throw new NotFoundException("Маршрут не найден");
        },
      );
      return res.status(method === "POST" ? 201 : 200).json(result);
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
                : "Сервис задач временно недоступен",
          },
        });
    }
  }
}
