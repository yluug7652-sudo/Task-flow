import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createClient } from "redis";
import { z } from "zod";

/**
 * PHASE8 realtime fan-out over Redis pub/sub (multi-instance safe): one channel per USER.
 * Payloads are content-free invalidations (ids + type only); clients re-fetch through the
 * authorized REST API, so a leaked event never reveals a title or a foreign tenant's data.
 * Redis unavailability degrades to "no live push" — never blocks the API or the dispatcher.
 */
export const realtimeMessageSchema = z.strictObject({
  type: z.enum(["notification.created", "notification.updated", "membership.changed"]),
  organizationId: z.uuid(),
  notificationId: z.uuid().optional(),
  occurredAt: z.iso.datetime(),
});
export type RealtimeMessage = z.infer<typeof realtimeMessageSchema>;
/** Shared factory (also used by the worker's delivery rate counter); errors never log payloads. */
export function redisClient(url: string, reconnect: boolean) {
  const c = createClient({
    url,
    socket: {
      connectTimeout: 3000,
      reconnectStrategy: reconnect ? (n: number) => Math.min(5000, 200 * 2 ** n) : false,
    },
  });
  c.on("error", () => {
    /* degraded mode; callers decide */
  });
  return c;
}
type Client = ReturnType<typeof redisClient>;
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private publisher: Client | null = null;
  private subscriber: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private readonly listeners = new Map<string, Set<(m: RealtimeMessage) => void>>();
  constructor(private readonly config: ConfigService) {}
  private channel(userId: string) {
    return this.config.getOrThrow<string>("REALTIME_CHANNEL_PREFIX") + ":user:" + z.uuid().parse(userId);
  }
  private client(reconnect = true): Client {
    return redisClient(this.config.getOrThrow<string>("REDIS_URL"), reconnect);
  }
  private async pub(): Promise<Client> {
    if (this.publisher?.isReady) return this.publisher;
    if (!this.connecting) {
      const stale = this.publisher;
      this.publisher = null;
      if (stale?.isOpen) await stale.disconnect().catch(() => undefined);
      const c = this.client(false);
      this.connecting = c
        .connect()
        .then(() => {
          this.publisher = c;
          return c;
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return this.connecting!;
  }
  /** Best effort; returns false when Redis is unavailable (delivery stays durable in PostgreSQL). */
  async publish(userId: string, message: RealtimeMessage): Promise<boolean> {
    try {
      const c = await Promise.race([
        this.pub(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
      ]);
      await c.publish(this.channel(userId), JSON.stringify(realtimeMessageSchema.parse(message)));
      return true;
    } catch {
      return false;
    }
  }
  /** Subscribe a local listener to one user's channel; returns an unsubscribe function. */
  async listen(userId: string, listener: (m: RealtimeMessage) => void): Promise<() => Promise<void>> {
    const channel = this.channel(userId);
    if (!this.subscriber?.isOpen) {
      const stale = this.subscriber;
      this.subscriber = null;
      this.listeners.clear();
      if (stale?.isOpen) await stale.disconnect().catch(() => undefined);
      const c = this.client(true);
      await Promise.race([
        c.connect(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
      ]).catch(async (e) => {
        await c.disconnect().catch(() => undefined);
        throw e;
      });
      this.subscriber = c;
    }
    const sub = this.subscriber;
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
      await sub.subscribe(channel, (raw) => {
        let parsed: RealtimeMessage;
        try {
          parsed = realtimeMessageSchema.parse(JSON.parse(raw));
        } catch {
          return;
        }
        for (const l of this.listeners.get(channel) ?? []) l(parsed);
      });
    }
    set.add(listener);
    return async () => {
      const current = this.listeners.get(channel);
      current?.delete(listener);
      if (current && current.size === 0) {
        this.listeners.delete(channel);
        await sub.unsubscribe(channel).catch(() => undefined);
      }
    };
  }
  async onModuleDestroy() {
    for (const c of [this.publisher, this.subscriber])
      if (c?.isOpen) await c.quit().catch(() => undefined);
  }
}
