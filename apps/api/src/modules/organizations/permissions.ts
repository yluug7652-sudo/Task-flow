import type { OrganizationRole } from '@taskflow/shared';
export const organizationPermissions = {
  OWNER: ['organization.read', 'organization.manage', 'organization.delete', 'members.manage', 'billing.manage', 'audit.read', 'workspace.create', 'content.write'],
  ADMIN: ['organization.read', 'organization.manage', 'members.manage', 'audit.read', 'workspace.create', 'content.write'],
  MEMBER: ['organization.read', 'workspace.create', 'content.write'],
  GUEST: ['organization.read'],
} as const satisfies Record<OrganizationRole, readonly string[]>;
export type OrganizationPermission = (typeof organizationPermissions)[OrganizationRole][number];
export function hasOrganizationPermission(role: OrganizationRole, permission: OrganizationPermission): boolean {
  return (organizationPermissions[role] as readonly string[]).includes(permission);
}
