import type { OrganizationRole } from "@taskflow/shared";

// Server-side source of truth for organization-level permissions (PHASE1 baseline, PHASE7 extended).
// Resource ACL (workspace/project visibility, project roles) is ALWAYS checked in addition.
export const organizationPermissions = {
  OWNER: [
    "organization.read",
    "organization.manage",
    "organization.delete",
    "members.read",
    "members.read_email",
    "members.invite",
    "invitations.manage",
    "members.manage",
    "ownership.transfer",
    "billing.manage",
    "audit.read",
    "analytics.read",
    "workspace.create",
    "workspace.manage_visible",
    "content.write",
  ],
  ADMIN: [
    "organization.read",
    "organization.manage",
    "members.read",
    "members.read_email",
    "members.invite",
    "invitations.manage",
    "members.manage",
    "audit.read",
    "analytics.read",
    "workspace.create",
    "workspace.manage_visible",
    "content.write",
  ],
  MEMBER: [
    "organization.read",
    "members.read",
    "workspace.create",
    "content.write",
  ],
  GUEST: ["organization.read"],
} as const satisfies Record<OrganizationRole, readonly string[]>;
export type OrganizationPermission =
  (typeof organizationPermissions)[OrganizationRole][number];
export function hasOrganizationPermission(
  role: OrganizationRole,
  permission: OrganizationPermission,
): boolean {
  return (organizationPermissions[role] as readonly string[]).includes(
    permission,
  );
}
export function permissionsFor(role: OrganizationRole): string[] {
  return [...organizationPermissions[role]];
}

const rank: Record<OrganizationRole, number> = {
  OWNER: 3,
  ADMIN: 2,
  MEMBER: 1,
  GUEST: 0,
};
export type AssignableRole = Exclude<OrganizationRole, "OWNER">;
/** OWNER may manage every non-owner; ADMIN only strictly lower roles (MEMBER/GUEST). Never self. */
export function canManageMember(
  actor: { id: string; role: OrganizationRole },
  target: { id: string; role: OrganizationRole },
): boolean {
  if (actor.id === target.id) return false;
  if (!hasOrganizationPermission(actor.role, "members.manage")) return false;
  if (target.role === "OWNER") return false; // only the explicit ownership transfer flow
  return actor.role === "OWNER" || rank[target.role] < rank[actor.role];
}
/** Roles an actor may grant through invitation or role change: never OWNER, never >= own ADMIN level unless OWNER. */
export function assignableRoles(role: OrganizationRole): AssignableRole[] {
  if (role === "OWNER") return ["ADMIN", "MEMBER", "GUEST"];
  if (role === "ADMIN") return ["MEMBER", "GUEST"];
  return [];
}
export function canAssignRole(
  actor: OrganizationRole,
  role: OrganizationRole,
): role is AssignableRole {
  return (assignableRoles(actor) as OrganizationRole[]).includes(role);
}
/** Workspace roles a member with the given organization role may hold (GUEST is always read-only). */
export function allowedWorkspaceRoles(
  role: OrganizationRole,
): ("ADMIN" | "MEMBER" | "VIEWER")[] {
  return role === "GUEST" ? ["VIEWER"] : ["ADMIN", "MEMBER", "VIEWER"];
}
