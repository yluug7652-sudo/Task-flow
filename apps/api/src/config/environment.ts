import { z } from "zod";
import { authEnvironment } from "../modules/auth/auth.config";
import { aiEnvironment, refineAiEnvironment } from "../modules/ai/ai.config";

const int = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);
/** PHASE8 background delivery settings (worker + API realtime). All bounded; defaults are safe. */
export const deliveryEnvironment = z.object({
  OUTBOX_POLL_MS: int(100, 60000, 1000),
  OUTBOX_BATCH_SIZE: int(1, 200, 25),
  OUTBOX_MAX_ATTEMPTS: int(1, 20, 6),
  OUTBOX_BACKOFF_MS: int(100, 3600000, 5000),
  OUTBOX_BACKOFF_MAX_MS: int(1000, 86400000, 900000),
  OUTBOX_LEASE_MS: int(5000, 3600000, 120000),
  REMINDER_TICK_MS: int(1000, 3600000, 60000),
  REMINDER_HORIZON_HOURS: int(1, 168, 36),
  NOTIFICATION_EMAIL_HOURLY_LIMIT: int(1, 1000, 20),
  REALTIME_CHANNEL_PREFIX: z.string().regex(/^[a-zA-Z0-9:_-]{1,100}$/).default("taskflow:rt"),
  REALTIME_REVALIDATE_MS: int(1000, 600000, 60000),
  REALTIME_MAX_STREAMS_PER_USER: int(1, 20, 5),
  // Connections per minute. Behind the Next BFF every stream comes from the BFF address, so the
  // per-IP budget must cover all users of one web instance; the per-user budget stays tight.
  REALTIME_IP_LIMIT: int(1, 100000, 600),
  REALTIME_USER_LIMIT: int(1, 1000, 30),
  WORKER_HEALTH_PORT: int(1, 65535, 4010),
});
export const environmentSchema = authEnvironment
  .extend(deliveryEnvironment.shape)
  .extend(aiEnvironment.shape)
  .extend({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    API_HOST: z.string().default("127.0.0.1"),
    WEB_ORIGIN: z.string().url(),
  })
  .superRefine((env, ctx) => {
    refineAiEnvironment(env, ctx);
    if (new URL(env.WEB_ORIGIN).origin !== env.WEB_ORIGIN)
      ctx.addIssue({
        code: "custom",
        message: "WEB_ORIGIN must be an exact origin without trailing slash/path",
      });
    if (
      env.NODE_ENV === "production" &&
      (env.AUTH_COOKIE_SECURE !== "true" || !env.WEB_ORIGIN.startsWith("https://"))
    )
      ctx.addIssue({
        code: "custom",
        message: "Production requires HTTPS origin and Secure cookies",
      });
  });
