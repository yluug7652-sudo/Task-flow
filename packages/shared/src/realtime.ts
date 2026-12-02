import { z } from 'zod';
import { uuidSchema, timestampSchema, versionSchema } from './common';
export const realtimeSubscribeSchema = z.strictObject({
  organizationId: uuidSchema, projectId: uuidSchema.optional(),
});
export const realtimeEventSchema = z.strictObject({
  eventId: uuidSchema,
  type: z.enum(['task.created', 'task.updated', 'task.deleted', 'project.updated', 'notification.created', 'membership.revoked']),
  organizationId: uuidSchema, resourceId: uuidSchema,
  version: versionSchema, occurredAt: timestampSchema,
});
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>;
