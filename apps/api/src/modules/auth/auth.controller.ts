import {
  Controller,
  All,
  Req,
  Res,
  Param,
  HttpException,
  BadRequestException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import {
  registerSchema,
  loginSchema,
  passwordResetRequestSchema,
  passwordResetSchema,
  verificationSchema,
  sessionIdSchema,
} from "@taskflow/shared";
import { AuthService } from "./auth.service";
import { AuthLimiter } from "./auth.limiter";
import {
  cookieOptions,
  cookies,
  csrfCheck,
  csrfIssue,
  names,
} from "./auth.security";
import { TenantDatabaseService } from "../../database/tenant-database.service";
@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limiter: AuthLimiter,
    private readonly config: ConfigService,
    private readonly tenant: TenantDatabaseService,
  ) {}
  @All("auth/{*path}")
  async handle(@Req() req: Request, @Res() res: Response) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    const secure =
        this.config.getOrThrow<string>("AUTH_COOKIE_SECURE") === "true",
      n = names(secure);
    const path = req.path.replace(/^\/auth\//, "");
    try {
      await this.limiter.hit(
        "global",
        req.ip ?? "unknown",
        this.config.getOrThrow<number>("AUTH_GLOBAL_IP_LIMIT"),
        60,
      );
      if (req.method === "GET" && path === "csrf")
        return res.json(csrfIssue(req, res, secure));
      if (req.method === "POST")
        csrfCheck(req, secure, this.config.getOrThrow<string>("WEB_ORIGIN"));
      const parse = <T>(schema: z.ZodType<T>): T => {
        const parsed = schema.safeParse(req.body);
        if (!parsed.success)
          throw new BadRequestException("Проверьте формат полей");
        return parsed.data;
      };
      const ip = req.ip ?? "unknown";
      if (req.method === "POST" && path === "register") {
        await this.limiter.hit(
          "register-ip",
          ip,
          this.config.getOrThrow<number>("AUTH_REGISTER_IP_LIMIT"),
          3600,
        );
        const data = parse(registerSchema);
        await this.limiter.hit("register-email", data.email, 3, 3600);
        return res.status(202).json(await this.auth.register(data));
      }
      if (req.method === "POST" && path === "login") {
        const data = parse(loginSchema);
        await this.limiter.hit(
          "login-ip",
          ip,
          this.config.getOrThrow<number>("AUTH_LOGIN_IP_LIMIT"),
          60,
        );
        const attempt = await this.limiter.hit(
          "login-email",
          data.email,
          10,
          900,
        );
        // Bounded progressive backoff applies equally to known and unknown emails.
        if (attempt > 1) await delay(Math.min((attempt - 1) * 100, 900));
        const result = await this.auth.login(
          data.email,
          data.password,
          cookies(req)[n.session],
        );
        res.cookie(n.session, result.token, {
          ...cookieOptions(secure),
          maxAge:
            this.config.getOrThrow<number>("AUTH_ABSOLUTE_SECONDS") * 1000,
        });
        return res.json({ message: "Вход выполнен" });
      }
      if (
        req.method === "POST" &&
        ["forgot-password", "resend-verification"].includes(path)
      ) {
        const data = parse(passwordResetRequestSchema);
        await this.limiter.hit(
          "mail-ip",
          ip,
          this.config.getOrThrow<number>("AUTH_MAIL_IP_LIMIT"),
          3600,
        );
        await this.limiter.hit("mail-email", data.email, 3, 3600);
        return res
          .status(202)
          .json(
            await this.auth.requestEmail(
              data.email,
              path === "forgot-password"
                ? "PASSWORD_RESET"
                : "EMAIL_VERIFICATION",
            ),
          );
      }
      if (
        req.method === "POST" &&
        ["verify-email", "reset-password"].includes(path)
      ) {
        await this.limiter.hit("token-ip", ip, 20, 60);
        const data =
          path === "verify-email"
            ? parse(verificationSchema)
            : parse(passwordResetSchema);
        return res.json(
          await this.auth.consume(
            data.token,
            path === "verify-email" ? "EMAIL_VERIFICATION" : "PASSWORD_RESET",
            "password" in data && typeof data.password === "string"
              ? data.password
              : undefined,
          ),
        );
      }
      const p = await this.auth.authenticate(cookies(req)[n.session]);
      await this.limiter.hit(
        "member",
        p.user.id,
        this.config.getOrThrow<number>("AUTH_MEMBER_READ_LIMIT"),
        60,
      );
      if (req.method === "GET" && path === "me")
        return res.json(await this.auth.me(p));
      if (req.method === "GET" && path === "sessions")
        return res.json({
          sessions: await this.auth.sessions(p),
          currentSessionId: p.session.id,
        });
      if (req.method === "POST" && path === "rotate") {
        const next = await this.auth.rotate(p);
        res.cookie(n.session, next.token, {
          ...cookieOptions(secure),
          maxAge:
            this.config.getOrThrow<number>("AUTH_ABSOLUTE_SECONDS") * 1000,
        });
        return res.json({ message: "Сессия обновлена" });
      }
      if (req.method === "POST" && path === "logout") {
        await this.auth.revoke(p);
        res.clearCookie(n.session, cookieOptions(secure));
        res.clearCookie(n.csrf, cookieOptions(secure));
        return res.json({ message: "Вы вышли" });
      }
      if (req.method === "POST" && path === "sessions/revoke-others")
        return res.json(await this.auth.revoke(p, undefined, true));
      if (req.method === "POST" && /^sessions\/[^/]+\/revoke$/.test(path)) {
        const id = sessionIdSchema.safeParse(path.split("/")[1]);
        if (!id.success) throw new BadRequestException("Invalid session ID");
        return res.json(await this.auth.revoke(p, id.data));
      }
      return res.status(404).json({ statusCode: 404, message: "Not found" });
    } catch (e) {
      if (e instanceof HttpException) {
        const body = e.getResponse();
        if (
          e.getStatus() === 429 &&
          typeof body === "object" &&
          "retryAfter" in body
        )
          res.setHeader("Retry-After", String(body.retryAfter));
        return res.status(e.getStatus()).json(body);
      }
      // Never return ORM/SMTP errors or credentials to clients, and never log request bodies.
      return res
        .status(503)
        .json({
          statusCode: 503,
          message: "Authentication temporarily unavailable",
        });
    }
  }
  @All("organizations/:organizationId/context")
  async context(
    @Param("organizationId") id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    res.setHeader("Cache-Control", "no-store");
    const secure =
      this.config.getOrThrow<string>("AUTH_COOKIE_SECURE") === "true";
    if (req.method !== "GET")
      return res.status(405).json({ message: "Method not allowed" });
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success)
      throw new BadRequestException("Invalid organization ID");
    await this.limiter.hit(
      "context-ip",
      req.ip ?? "unknown",
      this.config.getOrThrow<number>("AUTH_GLOBAL_IP_LIMIT"),
      60,
    );
    const p = await this.auth.authenticate(cookies(req)[names(secure).session]);
    return res.json(
      await this.tenant.withOrganization(
        { userId: p.user.id, organizationId: parsed.data },
        async (tx, m) => ({
          organization: await tx.organization.findUnique({
            where: { id: parsed.data },
            select: { id: true, name: true },
          }),
          role: m.role,
        }),
      ),
    );
  }
}
