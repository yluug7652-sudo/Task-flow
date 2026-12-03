import "reflect-metadata";
import { createServer } from "node:http";
import { NestFactory } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { WorkerModule } from "./modules/queues/worker.module";
import { OutboxDispatcher } from "./modules/queues/outbox-dispatcher.service";
import { ReminderScheduler } from "./modules/queues/reminder-scheduler.service";
import { DeliveryHandlers } from "./modules/queues/delivery-handlers.service";

/**
 * PHASE8 background worker: outbox dispatcher + reminder scheduler. Scales horizontally (SKIP LOCKED
 * leases + per-tenant advisory locks). Loopback health endpoint for orchestration/E2E readiness.
 * Production mail requires MAIL_TRANSPORT=smtp (enforced by InvitationMailer/AuthMailer rules).
 */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ["error", "warn"] });
  app.enableShutdownHooks();
  const config = app.get(ConfigService);
  if (config.get("NODE_ENV") === "production" && config.get("MAIL_TRANSPORT") !== "smtp")
    throw new Error("Production requires a real SMTP transport; file mail is development only");
  const dispatcher = app.get(OutboxDispatcher);
  const scheduler = app.get(ReminderScheduler);
  const handlers = app.get(DeliveryHandlers);
  dispatcher.start();
  scheduler.start();
  const health = createServer(async (req, res) => {
    if (req.url !== "/health") {
      res.writeHead(404).end();
      return;
    }
    const redis = await handlers.redisCounter().ping();
    const stale = !dispatcher.lastTickAt || Date.now() - dispatcher.lastTickAt.getTime() > 30000;
    res.writeHead(stale ? 503 : 200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(
      JSON.stringify({
        status: stale ? "starting" : "ok",
        dispatcher: { lastTickAt: dispatcher.lastTickAt, lastError: dispatcher.lastError, ...dispatcher.stats },
        reminders: { lastSweepAt: scheduler.lastSweepAt, lastError: scheduler.lastError, ...scheduler.stats },
        redis: redis ? "up" : "down",
      }),
    );
  });
  health.listen(config.getOrThrow<number>("WORKER_HEALTH_PORT"), "127.0.0.1");
  const shutdown = async () => {
    health.close();
    await dispatcher.stop();
    await scheduler.stop();
    await handlers.redisCounter().close();
    await app.close();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
  console.log("TASKFLOW worker ready");
}
void bootstrap();
