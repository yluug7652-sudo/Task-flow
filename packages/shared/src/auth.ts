import { z } from "zod";
const email = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
export const registerSchema = z.strictObject({
  email,
  displayName: z.string().trim().min(1).max(100),
  password: z.string().min(12).max(128),
});
export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
export const passwordResetRequestSchema = z.strictObject({ email });
export const opaqueTokenSchema = z.string().min(32).max(512);
export const passwordResetSchema = z.strictObject({
  token: opaqueTokenSchema,
  password: z.string().min(12).max(128),
});

export const verificationSchema = z.strictObject({ token: opaqueTokenSchema });
export const sessionIdSchema = z.uuid();
