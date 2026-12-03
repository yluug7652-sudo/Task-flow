import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { retryDelayMs } from "@taskflow/shared";
import { TenantDatabaseService } from "../../database/tenant-database.service";
import { DeliveryHandlers, type OutboxJob } from "./delivery-handlers.service";
import { errorCode, log } from "./delivery-support";

/**
 * PHASE8 transactional-outbox dispatcher (PostgreSQL as the durable queue).
 *  - Claim: one cross-tenant statement under the 'outbox-dispatcher' RLS scope, FOR UPDATE SKIP LOCKED
 *    + time-bound lease (lockedUntil/lockToken) → safe with N worker replicas; a crashed worker's lease
 *    simply expires and the event is re-claimed (at-least-once).
 *  - Process: handler in the event's own tenant context; finalize only if we still own the lease.
 *  - Failure: exponential backoff via availableAt; after OUTBOX_MAX_ATTEMPTS → dead-letter
 *    (deadLetteredAt + lastErrorCode, visible to org admins, manual retry).
 * Logs are structured and content-free (event id/type/attempt/code only).
 */
@Injectable()
export class OutboxDispatcher {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = true;
  lastTickAt: Date | null = null;
  lastError: string | null = null;
  readonly stats = { processed: 0, retried: 0, deadLettered: 0, deferred: 0 };
  constructor(
    private readonly tenant: TenantDatabaseService,
    private readonly config: ConfigService,
    private readonly handlers: DeliveryHandlers,
  ) {}
  start() {
    this.stopped = false;
    this.schedule(0);
  }
  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    while (this.running) await new Promise((r) => setTimeout(r, 50));
  }
  private schedule(ms: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.loop(), ms);
  }
  private async loop() {
    let claimed = 0;
    try {
      claimed = await this.tick();
      this.lastError = null;
    } catch (e) {
      this.lastError = errorCode(e);
      log("warn", "outbox.tick_failed", { code: this.lastError });
    }
    // Drain quickly while there is backlog; otherwise poll.
    this.schedule(claimed >= this.config.getOrThrow<number>("OUTBOX_BATCH_SIZE") ? 0 : this.config.getOrThrow<number>("OUTBOX_POLL_MS"));
  }
  /** One claim + process round. Returns the number of claimed events. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const token = randomUUID();
      const lease = this.config.getOrThrow<number>("OUTBOX_LEASE_MS");
      const batch = this.config.getOrThrow<number>("OUTBOX_BATCH_SIZE");
      const jobs = await this.tenant.withWorkerScope("outbox-dispatcher", (tx) =>
        tx.$queryRaw<OutboxJob[]>`
          UPDATE "OutboxEvent" o
          SET "lockedUntil" = now() + make_interval(secs => ${lease / 1000}::double precision),
              "lockToken" = ${token}::uuid, attempts = o.attempts + 1, "lastAttemptAt" = now()
          WHERE o.id IN (
            SELECT id FROM "OutboxEvent"
            WHERE "publishedAt" IS NULL AND "deadLetteredAt" IS NULL AND "availableAt" <= now()
              AND ("lockedUntil" IS NULL OR "lockedUntil" < now())
            ORDER BY "availableAt", id
            LIMIT ${batch}
            FOR UPDATE SKIP LOCKED)
          RETURNING o.id, o."organizationId", o."eventType", o."resourceId", o."resourceVersion", o.attempts`,
      );
      this.lastTickAt = new Date();
      const queue = [...jobs];
      await Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, async () => {
          for (let job = queue.shift(); job; job = queue.shift()) await this.process(job, token);
        }),
      );
      return jobs.length;
    } finally {
      this.running = false;
    }
  }
  private async finalize(job: OutboxJob, token: string, data: Record<string, unknown>) {
    await this.tenant.withWorkerTenant(job.organizationId, (tx) =>
      tx.outboxEvent.updateMany({
        where: { id: job.id, organizationId: job.organizationId, lockToken: token },
        data: { lockedUntil: null, lockToken: null, ...data },
      }),
    );
  }
  private async process(job: OutboxJob, token: string) {
    try {
      const result = await this.handlers.handle(job);
      if (result.deferUntil) {
        this.stats.deferred++;
        // A deferral (quiet hours) is not a failed attempt.
        await this.finalize(job, token, { availableAt: result.deferUntil, attempts: Math.max(0, job.attempts - 1) });
        log("info", "outbox.deferred", { id: job.id, type: job.eventType, until: result.deferUntil.toISOString() });
        return;
      }
      await this.finalize(job, token, { publishedAt: new Date(), lastErrorCode: null });
      this.stats.processed++;
      log("info", "outbox.published", { id: job.id, type: job.eventType, attempt: job.attempts, outcome: result.outcome });
    } catch (e) {
      const code = errorCode(e);
      const max = this.config.getOrThrow<number>("OUTBOX_MAX_ATTEMPTS");
      if (job.attempts >= max) {
        this.stats.deadLettered++;
        await this.finalize(job, token, { deadLetteredAt: new Date(), lastErrorCode: code }).catch(() => undefined);
        await this.handlers.onDeadLetter(job, code).catch(() => undefined);
        log("error", "outbox.dead_lettered", { id: job.id, type: job.eventType, attempt: job.attempts, code });
      } else {
        this.stats.retried++;
        const delay = retryDelayMs(
          job.attempts,
          this.config.getOrThrow<number>("OUTBOX_BACKOFF_MS"),
          this.config.getOrThrow<number>("OUTBOX_BACKOFF_MAX_MS"),
        );
        await this.finalize(job, token, { availableAt: new Date(Date.now() + delay), lastErrorCode: code }).catch(() => undefined);
        log("warn", "outbox.retry_scheduled", { id: job.id, type: job.eventType, attempt: job.attempts, code, delayMs: delay });
      }
    }
  }
}
