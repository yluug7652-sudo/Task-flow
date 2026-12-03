import { z } from "zod";
export const authEnvironment = z.object({
  AUTH_RATE_NAMESPACE: z.string().regex(/^[a-zA-Z0-9:_-]{1,100}$/).default("taskflow:auth"),
  AUTH_MEMBER_READ_LIMIT: z.coerce.number().int().min(1).max(2000).default(120),
  AUTH_GLOBAL_IP_LIMIT: z.coerce.number().int().min(1).max(2000).default(120),
  AUTH_COOKIE_SECURE: z.enum(["true", "false"]).default("false"),
  AUTH_IDLE_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(604800)
    .default(604800),
  AUTH_ABSOLUTE_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(2592000)
    .default(2592000),
  AUTH_VERIFY_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86400)
    .default(86400),
  AUTH_RESET_SECONDS: z.coerce.number().int().min(60).max(3600).default(1800),
  // PHASE7 per-IP limit for invitation token endpoints (preview/accept/decline), per minute.
  INVITATION_TOKEN_IP_LIMIT: z.coerce.number().int().min(1).max(2000).default(20),
  // PHASE7 organization invitation lifetime: default 7 days, bounded 1 hour..30 days.
  INVITATION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(3600)
    .max(2592000)
    .default(604800),
  AUTH_LOGIN_IP_LIMIT: z.coerce.number().int().min(1).max(100).default(5),
  AUTH_REGISTER_IP_LIMIT: z.coerce.number().int().min(1).max(100).default(5),
  AUTH_MAIL_IP_LIMIT: z.coerce.number().int().min(1).max(100).default(5),
  MAIL_TRANSPORT: z.enum(["file", "smtp"]).default("file"),
  MAIL_DIRECTORY: z.string().default("../../.local/mail"),
  MAIL_FROM: z.email().default("noreply@taskflow.local"),
  SMTP_URL: z.url().optional(),
});
