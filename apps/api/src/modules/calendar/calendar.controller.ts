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
  calendarEventCreateSchema,
  calendarItemUpdateSchema,
  calendarItemDeleteSchema,
  calendarRangeSchema,
  calendarTimeZoneSchema,
} from "@taskflow/shared";
import { AuthService } from "../auth/auth.service";
import { AuthLimiter } from "../auth/auth.limiter";
import { cookies, names, csrfCheck } from "../auth/auth.security";
import { CalendarService } from "./calendar.service";
@Controller("organizations/:organizationId/calendar")
export class CalendarController {
  constructor(
    private readonly calendar: CalendarService,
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
        "calendar-ip",
        req.ip ?? "unknown",
        this.config.getOrThrow<number>("AUTH_GLOBAL_IP_LIMIT"),
        60,
      );
      const principal = await this.auth.authenticate(
        cookies(req)[names(secure).session],
      );
      await this.limiter.hit("calendar-user", principal.user.id, 120, 60);
      const parts = (req.path.split("/calendar")[1] ?? "")
        .split("/")
        .filter(Boolean);
      const [kind, id] = parts;
      if (parts.length > 2) throw new NotFoundException("Маршрут не найден");
      if (id) parse(z.uuid(), id);
      const result = await this.calendar.run(
        principal.user.id,
        organizationId,
        async (tx, m) => {
          if (kind === "items" && !id && req.method === "GET")
            return this.calendar.list(
              tx,
              organizationId,
              m,
              parse(calendarRangeSchema, req.query),
            );
          if (kind === "preferences" && !id) {
            if (req.method === "GET") {
              parse(z.strictObject({}), req.query);
              return this.calendar.preferences(tx, principal.user.id);
            }
            if (req.method === "PATCH")
              return this.calendar.preferences(
                tx,
                principal.user.id,
                parse(
                  z.strictObject({ timeZone: calendarTimeZoneSchema }),
                  req.body,
                ).timeZone,
              );
          }
          if (kind === "events" && !id && req.method === "POST")
            return this.calendar.create(
              tx,
              organizationId,
              m,
              parse(calendarEventCreateSchema, req.body),
            );
          if (
            (kind === "events" || kind === "tasks") &&
            id &&
            ["PATCH", "DELETE"].includes(req.method)
          ) {
            const deleting = req.method === "DELETE";
            return this.calendar.mutate(
              tx,
              organizationId,
              m,
              kind === "events" ? "EVENT" : "TASK",
              id,
              deleting
                ? parse(calendarItemDeleteSchema, req.body)
                : parse(calendarItemUpdateSchema, req.body),
              deleting,
            );
          }
          throw new NotFoundException("Маршрут не найден");
        },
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
                : "Календарь временно недоступен",
          },
        });
    }
  }
}
