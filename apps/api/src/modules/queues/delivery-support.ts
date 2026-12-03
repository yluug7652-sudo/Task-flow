import { Prisma } from "@prisma/client";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { redisClient } from "../realtime/realtime.service";
type Tx = Prisma.TransactionClient;

/** Retryable failure with a stable, content-free code (stored as OutboxEvent.lastErrorCode). */
export class DeliveryError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
/** Never stores provider messages/recipients: only a short machine code. */
export function errorCode(e: unknown): string {
  if (e instanceof DeliveryError) return e.code;
  const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
  if (/^[A-Z0-9_]{2,40}$/.test(code)) return ("MAIL_" + code).slice(0, 100);
  return (e instanceof Error ? e.constructor.name : "UNKNOWN").replace(/[^A-Za-z0-9_]/g, "").slice(0, 100) || "UNKNOWN";
}
export type Ledger = { id: string; status: "PENDING" | "SENT" | "FAILED" | "SKIPPED" };
/** Idempotent delivery ledger row (UNIQUE organizationId+idempotencyKey). */
export async function ledger(
  tx: Tx,
  input: { organizationId: string; key: string; purpose: string; notificationId?: string; invitationId?: string },
): Promise<Ledger> {
  await tx.$executeRaw`
    INSERT INTO "NotificationDelivery" (id, "organizationId", channel, purpose, "idempotencyKey",
      "notificationId", "invitationId", status, attempts, "createdAt", "updatedAt")
    VALUES (${randomUUID()}::uuid, ${input.organizationId}::uuid, 'EMAIL', ${input.purpose}, ${input.key},
      ${input.notificationId ?? null}::uuid, ${input.invitationId ?? null}::uuid, 'PENDING', 0, now(), now())
    ON CONFLICT ("organizationId", "idempotencyKey") DO NOTHING`;
  const row = await tx.notificationDelivery.findUniqueOrThrow({
    where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.key } },
    select: { id: true, status: true },
  });
  return row;
}
/**
 * Fixed-window Redis counter for delivery rate limits (per user/hour). Lazy connection so the worker
 * starts and keeps dispatching while Redis is down; callers treat `null` as "unavailable → retry later".
 */
export class RedisCounter {
  private client: ReturnType<typeof redisClient> | null = null;
  constructor(private readonly config: ConfigService) {}
  async hit(key: string, seconds: number): Promise<number | null> {
    try {
      if (!this.client?.isReady) {
        const old = this.client;
        this.client = null;
        if (old?.isOpen) await old.disconnect().catch(() => undefined);
        const c = redisClient(this.config.getOrThrow<string>("REDIS_URL"), false);
        await c.connect();
        this.client = c;
      }
      const c = this.client!;
      const name = this.config.getOrThrow<string>("AUTH_RATE_NAMESPACE") + ":delivery:" + key;
      const n = await c.incr(name);
      if (n === 1) await c.expire(name, seconds);
      return n;
    } catch {
      return null;
    }
  }
  async ping(): Promise<boolean> {
    try {
      return (await this.hit("ping", 60)) !== null;
    } catch {
      return false;
    }
  }
  async close() {
    if (this.client?.isOpen) await this.client.quit().catch(() => undefined);
  }
}

/** Structured, content-free log line (ids/types/codes only). */
export function log(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown>) {
  const line = JSON.stringify({ level, event, at: new Date().toISOString(), ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}
