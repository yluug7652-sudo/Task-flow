import { z } from "zod";
import { versionSchema, timestampSchema, projectRoleSchema } from "./common";
import { taskStatusSchema, taskPrioritySchema } from "./tasks";
import type { TaskEngineItem } from "./task-engine";
const name = z.string().trim().min(1).max(160);
const version = { version: versionSchema };
export const projectPageSchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().min(1).max(2048).optional(),
});
export const projectQuerySchema = projectPageSchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  // PHASE7 workspace context filter; still intersected with server-side project ACL.
  workspaceId: z.uuid().optional(),
});
export const boardQuerySchema = projectQuerySchema.extend({
  priority: taskPrioritySchema.optional(),
});
export const workspaceCreateSchema = z.strictObject({
  name: name.max(100),
  // PHASE7: optional, default ORGANIZATION keeps the PHASE5 create contract unchanged.
  visibility: z.enum(["PRIVATE", "ORGANIZATION"]).optional(),
});
const fields = {
  name,
  description: z.string().max(8000).nullable().optional(),
  visibility: z.enum(["PRIVATE", "ORGANIZATION"]).optional(),
  dueAt: timestampSchema.nullable().optional(),
};
export const projectCreateSchema = z.strictObject({
  workspaceId: z.uuid(),
  ...fields,
});
export const projectUpdateSchema = z
  .strictObject({
    ...version,
    name: name.optional(),
    description: fields.description,
    visibility: fields.visibility,
    dueAt: fields.dueAt,
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 1);
export const projectVersionSchema = z.strictObject(version);
export const projectColumnCreateSchema = z.strictObject({
  ...version,
  name: name.max(100),
  status: taskStatusSchema,
});
export const projectColumnUpdateSchema = z
  .strictObject({
    ...version,
    name: name.max(100).optional(),
    status: taskStatusSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 1);
export const projectColumnOrderSchema = z.strictObject({
  ...version,
  columnIds: z.array(z.uuid()).min(1).max(20),
});
export const boardMoveSchema = z.strictObject({
  ...version,
  taskId: z.uuid(),
  columnId: z.uuid(),
  beforeTaskId: z.uuid().nullable().optional(),
});
export const projectTaskCreateSchema = z.strictObject({
  ...version,
  title: z.string().trim().min(1).max(300),
  description: z.string().max(8000).nullable().optional(),
  priority: taskPrioritySchema.optional(),
  dueAt: timestampSchema.nullable().optional(),
  columnId: z.uuid().optional(),
});
export const projectTaskAttachSchema = z.strictObject({
  ...version,
  taskVersion: versionSchema,
  columnId: z.uuid().optional(),
});
export const projectMemberCreateSchema = z.strictObject({
  ...version,
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  role: projectRoleSchema,
});
export const projectMemberUpdateSchema = z.strictObject({
  ...version,
  role: projectRoleSchema,
});
export const projectDependencySchema = z.strictObject({
  ...version,
  dependsOnTaskId: z.uuid(),
});
export type ProjectItem = {
  id: string;
  organizationId: string;
  workspaceId: string;
  name: string;
  description: string | null;
  visibility: "PRIVATE" | "ORGANIZATION";
  dueAt: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  role: z.infer<typeof projectRoleSchema>;
  progress: { total: number; done: number; percent: number };
};
export type ColumnItem = {
  id: string;
  name: string;
  status: z.infer<typeof taskStatusSchema>;
  position: string;
};
export type BoardTask = TaskEngineItem & {
  columnId: string | null;
  position: string;
};
export type ProjectMemberItem = {
  id: string;
  memberId: string;
  role: z.infer<typeof projectRoleSchema>;
  displayName: string;
  email: string;
};
