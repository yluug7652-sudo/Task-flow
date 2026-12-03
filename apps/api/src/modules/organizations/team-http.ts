import { HttpException, BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuthService, type Principal } from "../auth/auth.service";
import { AuthLimiter } from "../auth/auth.limiter";
import { cookies, names, csrfCheck } from "../auth/auth.security";

export type TeamContext = {
  principal: Principal;
  requestId: string;
  ip: string;
  limiter: AuthLimiter;
};
export const parseInput = <T>(schema: z.ZodType<T>, data: unknown): T => {
  const parsed = schema.safeParse(data ?? {});
  if (!parsed.success) throw new BadRequestException("Проверьте формат полей");
  return parsed.data;
};
/** Typed domain error with a stable machine-readable reason (never secrets). */
export function teamError(status: number, message: string, reason?: string) {
  return new HttpException({ message, ...(reason ? { reason } : {}) }, status);
}
const codes: Record<number, string> = {
  400: "VALIDATION_ERROR",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  410: "INVITATION_UNAVAILABLE",
  429: "RATE_LIMITED",
};

/**
 * Shared HTTP boundary for PHASE7 controllers, following the PHASE4-6 domain controller conventions:
 * no-store, request id, exact Origin + session-bound CSRF for every mutation, Redis IP limit BEFORE the
 * session DB lookup, verified session, per-user limit, uniform sanitized error envelope.
 */
@Injectable()
export class TeamHttp {
  constructor(
    private readonly auth: AuthService,
    private readonly limiter: AuthLimiter,
    private readonly config: ConfigService,
  ) {}
  async handle(
    req: Request,
    res: Response,
    scope: string,
    work: (ctx: TeamContext) => Promise<{ status?: number; body: unknown }>,
  ) {
    res.setHeader("Cache-Control", "no-store");
    const requestId = randomUUID();
    res.setHeader("X-Request-ID", requestId);
    try {
      const secure =
        this.config.getOrThrow<string>("AUTH_COOKIE_SECURE") === "true";
      if (req.method !== "GET")
        csrfCheck(req, secure, this.config.getOrThrow<string>("WEB_ORIGIN"));
      const ip = req.ip ?? "unknown";
      await this.limiter.hit(
        scope + "-ip",
        ip,
        this.config.getOrThrow<number>("AUTH_GLOBAL_IP_LIMIT"),
        60,
      );
      const principal = await this.auth.authenticate(
        cookies(req)[names(secure).session],
      );
      await this.limiter.hit(scope + "-user", principal.user.id, 120, 60);
      const result = await work({
        principal,
        requestId,
        ip,
        limiter: this.limiter,
      });
      return res
        .status(result.status ?? (req.method === "POST" ? 201 : 200))
        .json(result.body);
    } catch (e) {
      const status = e instanceof HttpException ? e.getStatus() : 503;
      const body = e instanceof HttpException ? e.getResponse() : undefined;
      const detail =
        typeof body === "object" && body !== null
          ? (body as { message?: unknown; reason?: unknown; retryAfter?: unknown })
          : {};
      if (status === 429)
        res.setHeader(
          "Retry-After",
          String(typeof detail.retryAfter === "number" ? detail.retryAfter : 60),
        );
      if (!(e instanceof HttpException))
        // Structured, content-free: no payload, email, token or ORM message.
        console.error(
          JSON.stringify({
            level: "error",
            scope,
            requestId,
            error: e instanceof Error ? e.constructor.name : "unknown",
            code:
              typeof e === "object" && e !== null && "code" in e
                ? String((e as { code: unknown }).code)
                : undefined,
          }),
        );
      return res.status(status).json({
        error: {
          // PHASE9: upstream (AI provider) failures surface as PROVIDER_UNAVAILABLE with a stable reason.
          code:
            e instanceof HttpException && [502, 503, 504].includes(status)
              ? "PROVIDER_UNAVAILABLE"
              : (codes[status] ?? "INTERNAL_ERROR"),
          requestId,
          message:
            e instanceof HttpException
              ? typeof detail.message === "string"
                ? detail.message
                : e.message
              : "Сервис команды временно недоступен",
          ...(typeof detail.reason === "string" ? { reason: detail.reason } : {}),
        },
      });
    }
  }
}
