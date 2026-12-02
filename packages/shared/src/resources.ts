import { z } from 'zod';
import { uuidSchema, timestampSchema, organizationRoleSchema, versionSchema, timeZoneSchema } from './common';
const name = z.string().trim().min(1).max(100);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);
export const createOrganizationSchema = z.strictObject({ name, slug });
export const createWorkspaceSchema = z.strictObject({ name, slug, visibility: z.enum(['PRIVATE', 'ORGANIZATION']).default('PRIVATE') });
export const createProjectSchema = z.strictObject({
  name: z.string().trim().min(1).max(160), description: z.string().max(50000).optional(),
  dueAt: timestampSchema.optional(), visibility: z.enum(['PRIVATE', 'ORGANIZATION']).default('PRIVATE'),
});
export const inviteMemberSchema = z.strictObject({
  email: z.email().max(254).transform((s) => s.toLowerCase()),
  role: organizationRoleSchema.exclude(['OWNER']),
});
export const createEventSchema = z.strictObject({
  title: z.string().trim().min(1).max(300), startsAt: timestampSchema, endsAt: timestampSchema,
  timeZone: timeZoneSchema, allDay: z.boolean().default(false),
  projectId: uuidSchema.optional(), taskId: uuidSchema.optional(), recurrenceRuleId: uuidSchema.optional(),
}).refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), 'endsAt must be after startsAt')
  .refine((v) => !v.taskId || !!v.projectId, 'A linked task requires projectId');
export const createGoalSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  targetValue: z.number().finite().positive(),
  dueAt: timestampSchema.optional(), parentGoalId: uuidSchema.optional(),
});
export const progressUpdateSchema = z.strictObject({ currentValue: z.number().finite().nonnegative(), version: versionSchema });
export const subscriptionPlanSchema = z.enum(['FREE', 'PRO', 'TEAM', 'BUSINESS']);
export const billingAvailabilitySchema = z.strictObject({
  available: z.boolean(), reason: z.enum(['NOT_CONFIGURED', 'PROVIDER_ERROR']).nullable(),
}).refine((v) => v.available ? v.reason === null : v.reason !== null, 'Availability must include an accurate reason');
export const aiFeatureSchema = z.enum([
  'TASK_BREAKDOWN', 'SMART_SCHEDULING', 'PRIORITY_ASSISTANT', 'DAILY_PLANNING',
  'PROJECT_ASSISTANT', 'NATURAL_LANGUAGE_INPUT', 'PRODUCTIVITY_INSIGHTS',
]);
export const aiSuggestionRequestSchema = z.strictObject({
  feature: aiFeatureSchema, projectId: uuidSchema.optional(), input: z.string().trim().min(1).max(10000),
});
export const aiSuggestionResponseSchema = z.strictObject({
  requestId: uuidSchema, requiresConfirmation: z.literal(true),
  suggestions: z.array(z.strictObject({ title: z.string().min(1).max(300), explanation: z.string().max(2000) })).max(50),
});

export const createRecurrenceSchema = z.strictObject({
  frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']),
  interval: z.number().int().min(1).max(365).default(1),
  byWeekday: z.array(z.enum(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'])).max(7).optional(),
  timeZone: timeZoneSchema, untilAt: timestampSchema.optional(),
  occurrenceCount: z.number().int().min(1).max(1000).optional(),
}).refine((value) => !(value.untilAt && value.occurrenceCount), 'Use untilAt or occurrenceCount, not both');
