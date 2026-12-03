import { Controller, Get, Req, Res, HttpException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { AuthService } from "../auth/auth.service";
import { AuthLimiter } from "../auth/auth.limiter";
import { cookies, names } from "../auth/auth.security";
import { RealtimeService } from "./realtime.service";

/**
 * PHASE8 authenticated realtime stream (Server-Sent Events). SSE instead of the planned Socket.IO:
 * Next.js route handlers (the BFF that owns the session cookie) can stream SSE but cannot proxy a
 * WebSocket upgrade, and notification push is one-directional. Same session/IP limits as REST;
 * the session is re-validated periodically and the stream closes on revocation/expiry.
 */
@Controller()
export class RealtimeController {
  private readonly open = new Map<string, number>();
  constructor(
    private readonly auth: AuthService,
    private readonly limiter: AuthLimiter,
    private readonly config: ConfigService,
    private readonly realtime: RealtimeService,
  ) {}
  @Get("realtime/stream")
  async stream(@Req() req: Request, @Res() res: Response) {
    res.setHeader("Cache-Control", "no-store");
    const secure = this.config.getOrThrow<string>("AUTH_COOKIE_SECURE") === "true";
    const token = cookies(req)[names(secure).session];
    let userId: string;
    try {
      await this.limiter.hit("realtime-ip", req.ip ?? "unknown", this.config.getOrThrow<number>("REALTIME_IP_LIMIT"), 60);
      userId = (await this.auth.authenticate(token)).user.id;
      await this.limiter.hit("realtime-user", userId, this.config.getOrThrow<number>("REALTIME_USER_LIMIT"), 60);
    } catch (e) {
      const status = e instanceof HttpException ? e.getStatus() : 503;
      return res.status(status).json({ error: { code: status === 401 ? "UNAUTHENTICATED" : status === 429 ? "RATE_LIMITED" : "UNAVAILABLE", message: "Поток событий недоступен" } });
    }
    const max = this.config.getOrThrow<number>("REALTIME_MAX_STREAMS_PER_USER");
    const count = this.open.get(userId) ?? 0;
    if (count >= max)
      return res.status(429).json({ error: { code: "RATE_LIMITED", message: "Слишком много открытых вкладок" } });
    let unlisten: (() => Promise<void>) | null = null;
    try {
      unlisten = await this.realtime.listen(userId, (m) => {
        res.write(`event: ${m.type}\ndata: ${JSON.stringify(m)}\n\n`);
      });
    } catch {
      return res.status(503).json({ error: { code: "UNAVAILABLE", message: "Поток событий временно недоступен" } });
    }
    this.open.set(userId, count + 1);
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    res.write("retry: 5000\nevent: ready\ndata: {}\n\n");
    let closed = false;
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 25000);
    const revalidate = setInterval(async () => {
      try {
        await this.auth.authenticate(token);
      } catch {
        if (!closed) {
          res.write("event: session.ended\ndata: {}\n\n");
          close();
        }
      }
    }, this.config.getOrThrow<number>("REALTIME_REVALIDATE_MS"));
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      clearInterval(revalidate);
      const n = (this.open.get(userId) ?? 1) - 1;
      if (n <= 0) this.open.delete(userId);
      else this.open.set(userId, n);
      void unlisten?.();
      res.end();
    };
    req.on("close", close);
  }
}
