import { z } from 'zod';
export const uuidSchema = z.uuid();
export const timestampSchema = z.iso.datetime({ offset: true });
export const organizationRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER', 'GUEST']);
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;
export const workspaceRoleSchema = z.enum(['ADMIN', 'MEMBER', 'VIEWER']);
export const projectRoleSchema = z.enum(['MANAGER', 'CONTRIBUTOR', 'VIEWER']);
export const tenantContextSchema = z.strictObject({ organizationId: uuidSchema, userId: uuidSchema });
export type TenantContext = z.infer<typeof tenantContextSchema>;
export const cursorSchema = z.string().min(1).max(2048);
export const paginationQuerySchema = z.strictObject({
  cursor: cursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const pageInfoSchema = z.strictObject({ nextCursor: cursorSchema.nullable(), hasMore: z.boolean() });
export const errorCodeSchema = z.enum([
  'VALIDATION_ERROR', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT',
  'RATE_LIMITED', 'PROVIDER_UNAVAILABLE', 'INTERNAL_ERROR',
]);
export const apiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: errorCodeSchema, message: z.string().max(500), requestId: uuidSchema,
    details: z.array(z.strictObject({ path: z.string().max(200), message: z.string().max(300) })).max(50).optional(),
  }),
});
export const versionSchema = z.number().int().positive();
export const timeZoneSchema = z.string().min(1).max(100).refine((zone) => {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
}, 'Unknown IANA time zone');
export function cursorPageSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({ data: z.array(item).max(100), pageInfo: pageInfoSchema });
}
