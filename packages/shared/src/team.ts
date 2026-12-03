import { z } from "zod";
import { opaqueTokenSchema } from "./auth";

// PHASE7 Team Workspace contracts. The backend remains the only source of authorization truth;
// these schemas only validate shape at both boundaries.
const name = z.string().trim().min(1).max(100);
const version = z.number().int().positive();
const page = {
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().min(1).max(2048).optional(),
};
export const assignableOrganizationRoleSchema = z.enum([
  "ADMIN",
  "MEMBER",
  "GUEST",
]);
export const memberStatusSchema = z.enum(["ACTIVE", "SUSPENDED", "REMOVED"]);
export const invitationStatusSchema = z.enum([
  "PENDING",
  "ACCEPTED",
  "DECLINED",
  "REVOKED",
  "EXPIRED",
]);
export const teamEmailSchema = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email())
  .transform((value) => value.toLowerCase());

export const organizationCreateSchema = z.strictObject({ name });
export const organizationUpdateSchema = z.strictObject({ version, name });
export const memberListQuerySchema = z.strictObject({
  ...page,
  q: z.string().trim().min(1).max(100).optional(),
  status: memberStatusSchema.optional(),
});
export const memberRoleUpdateSchema = z.strictObject({
  role: assignableOrganizationRoleSchema,
});
export const memberConfirmSchema = z.strictObject({
  confirm: z.literal(true),
});
export const ownershipTransferSchema = z.strictObject({
  targetMemberId: z.uuid(),
  confirmName: z.string().trim().min(1).max(100),
});
export const invitationCreateSchema = z.strictObject({
  email: teamEmailSchema,
  role: assignableOrganizationRoleSchema,
});
export const invitationListQuerySchema = z.strictObject({
  ...page,
  status: invitationStatusSchema.optional(),
});
export const invitationTokenSchema = z.strictObject({
  organizationId: z.uuid(),
  token: opaqueTokenSchema.regex(/^[\w-]{43}$/),
});
export const invitationRespondSchema = z.union([
  invitationTokenSchema,
  z.strictObject({ organizationId: z.uuid(), invitationId: z.uuid() }),
]);
export const workspaceListQuerySchema = z.strictObject({
  ...page,
  q: z.string().trim().min(1).max(100).optional(),
  archived: z.enum(["true", "false"]).optional(),
});
const visibility = z.enum(["PRIVATE", "ORGANIZATION"]);
export const workspaceUpdateSchema = z
  .strictObject({ version, name: name.optional(), visibility: visibility.optional() })
  .refine((v) => v.name !== undefined || v.visibility !== undefined, {
    message: "Nothing to update",
  });
export const workspaceArchiveSchema = z.strictObject({ version });
export const workspaceRoleInputSchema = z.enum(["ADMIN", "MEMBER", "VIEWER"]);
export const workspaceMemberAddSchema = z.strictObject({
  memberId: z.uuid(),
  role: workspaceRoleInputSchema,
});
export const workspaceMemberUpdateSchema = z.strictObject({
  role: workspaceRoleInputSchema,
});
export const auditQuerySchema = z.strictObject({
  ...page,
  action: z
    .string()
    .regex(/^[a-z_]+(\.[a-z_]+)*\.?$/)
    .max(100)
    .optional(),
});

export type MemberActions = {
  changeRole: ("ADMIN" | "MEMBER" | "GUEST")[];
  deactivate: boolean;
  reactivate: boolean;
  remove: boolean;
  transferOwnership: boolean;
};
export type TeamMember = {
  id: string;
  displayName: string;
  email?: string;
  role: "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
  status: z.infer<typeof memberStatusSchema>;
  joinedAt: string;
  isSelf: boolean;
  actions: MemberActions;
};
export type TeamInvitation = {
  id: string;
  email: string;
  role: "ADMIN" | "MEMBER" | "GUEST";
  status: z.infer<typeof invitationStatusSchema>;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  lastSentAt: string | null;
  sendCount: number;
  deliveryStatus: "PENDING" | "SENT" | "FAILED";
  acceptedAt: string | null;
  revokedAt: string | null;
  declinedAt: string | null;
  canManage: boolean;
};
export type TeamWorkspace = {
  id: string;
  name: string;
  visibility: "PRIVATE" | "ORGANIZATION";
  archivedAt: string | null;
  version: number;
  role: "ADMIN" | "MEMBER" | "VIEWER" | null;
  memberCount: number;
  projectCount: number;
  canManage: boolean;
};
export type OrganizationOverview = {
  id: string;
  name: string;
  version: number;
  createdAt: string;
  role: "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
  memberId: string;
  permissions: string[];
  assignableRoles: ("ADMIN" | "MEMBER" | "GUEST")[];
  counts: {
    members: number;
    workspaces: number;
    pendingInvitations: number | null;
  };
};
export type InvitationPreview = {
  id: string;
  organizationId: string;
  organizationName: string;
  invitedBy: string;
  role: "ADMIN" | "MEMBER" | "GUEST";
  expiresAt: string;
  status: z.infer<typeof invitationStatusSchema> | "WRONG_ACCOUNT";
  invitedEmailHint?: string;
};
