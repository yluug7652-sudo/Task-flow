import { z } from "zod";
import { timestampSchema, versionSchema } from "./common";
import { taskStatusSchema, taskPrioritySchema } from "./tasks";
const title = z.string().trim().min(1).max(300);
const fields = {
  title,
  description: z.string().max(8000).nullable().optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  dueAt: timestampSchema.nullable().optional(),
};
export const taskEngineCreateSchema = z.strictObject(fields);
export const taskEngineUpdateSchema = z
  .strictObject({
    ...taskEngineCreateSchema.partial().shape,
    version: versionSchema,
  })
  .refine((v) => Object.keys(v).length > 1, "Укажите изменение");
export const taskEngineVersionSchema = z.strictObject({
  version: versionSchema,
});
export const taskEngineQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().min(1).max(2048).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  tag: z.string().trim().min(1).max(60).optional(),
  due: z.enum(["overdue", "upcoming"]).optional(),
  sort: z
    .enum(["created-desc", "created-asc", "due-asc"])
    .default("created-desc"),
});
export const taskEngineChildQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().min(1).max(2048).optional(),
});
export const taskEngineSubtaskSchema = z.strictObject({
  version: versionSchema,
  title,
});
export const taskEngineSubtaskUpdateSchema = z
  .strictObject({
    version: versionSchema,
    title: title.optional(),
    status: taskStatusSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 1, "Укажите изменение");
export const taskEngineCommentSchema = z.strictObject({
  version: versionSchema,
  body: z.string().trim().min(1).max(4000),
});
export const taskEngineTagSchema = z.strictObject({
  version: versionSchema,
  name: z.string().trim().min(1).max(60),
});
export type TaskEngineQuery = z.infer<typeof taskEngineQuerySchema>;
export type TaskEngineCreate = z.infer<typeof taskEngineCreateSchema>;
export type TaskEngineUpdate = z.infer<typeof taskEngineUpdateSchema>;
export type TaskEngineItem = {
  id: string;
  organizationId: string;
  projectId: string | null;
  createdById: string;
  title: string;
  description: string | null;
  status: z.infer<typeof taskStatusSchema>;
  priority: z.infer<typeof taskPrioritySchema>;
  dueAt: string | null;
  completedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  tags: { id: string; name: string }[];
  counts: { subtasks: number; comments: number };
};
export type TaskEnginePage<T> = {
  data: T[];
  pageInfo: { nextCursor: string | null; hasMore: boolean };
};
export type TaskEngineSubtask = {
  id: string;
  title: string;
  status: z.infer<typeof taskStatusSchema>;
};
export type TaskEngineComment = {
  id: string;
  body: string;
  authorId: string;
  createdAt: string;
  editedAt: string | null;
  author: { user: { displayName: string } };
};
