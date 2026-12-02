import { z } from 'zod';
import { uuidSchema, timestampSchema, versionSchema, cursorPageSchema } from './common';
export const taskStatusSchema = z.enum(['BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELED']);
export const taskPrioritySchema = z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT']);
const taskFields = {
  title: z.string().trim().min(1).max(300),
  description: z.string().max(50000).nullable().optional(),
  status: taskStatusSchema.optional(), priority: taskPrioritySchema.optional(),
  assigneeId: uuidSchema.nullable().optional(), columnId: uuidSchema.nullable().optional(),
  dueAt: timestampSchema.nullable().optional(),
};
// Scope comes ONLY from the path + authenticated principal, not from payload fields.
export const createTaskSchema = z.strictObject(taskFields);
export const updateTaskSchema = z.strictObject({
  ...createTaskSchema.partial().shape, version: versionSchema,
}).refine((value) => Object.keys(value).length > 1, 'At least one change is required');
export const taskSchema = z.strictObject({
  id: uuidSchema, organizationId: uuidSchema, projectId: uuidSchema,
  title: taskFields.title, description: z.string().nullable(),
  status: taskStatusSchema, priority: taskPrioritySchema,
  assigneeId: uuidSchema.nullable(), columnId: uuidSchema.nullable(),
  dueAt: timestampSchema.nullable(), completedAt: timestampSchema.nullable(),
  version: versionSchema, createdAt: timestampSchema, updatedAt: timestampSchema,
});
export const taskPageSchema = cursorPageSchema(taskSchema);
export const createSubtaskSchema = z.strictObject({
  title: taskFields.title, assigneeId: uuidSchema.nullable().optional(), dueAt: timestampSchema.nullable().optional(),
});
export const createCommentSchema = z.strictObject({ body: z.string().trim().min(1).max(10000) });
export const createDependencySchema = z.strictObject({ dependsOnTaskId: uuidSchema });
export const createTagSchema = z.strictObject({ name: z.string().trim().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) });
export const attachmentRequestSchema = z.strictObject({
  fileName: z.string().min(1).max(255).refine((name) => !/[\\/\0]/.test(name), 'Invalid file name'),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain']),
  sizeBytes: z.number().int().positive().max(10 * 1024 * 1024),
});
export type Task = z.infer<typeof taskSchema>;
export type CreateTask = z.infer<typeof createTaskSchema>;

export const moveTaskSchema = z.strictObject({
  columnId: uuidSchema, beforeTaskId: uuidSchema.nullable().optional(), version: versionSchema,
});
