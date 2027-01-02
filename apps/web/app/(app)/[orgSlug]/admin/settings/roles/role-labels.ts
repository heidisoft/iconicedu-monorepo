import {
  ORG_ADMIN_ROLE_KEYS,
  ORG_MEMBER_ROLE_KEYS,
  ORG_PERMISSION_DETAILS,
  ORG_ROLE_DETAILS,
  type OrgPermissionKey,
  type RoleKey,
} from '@iconicedu/shared-types';

export const ROLE_GROUPS: Array<{
  label: string;
  description: string;
  roles: RoleKey[];
}> = [
  {
    label: 'Runs the organization',
    description: 'Owners, admins and staff use the admin areas their role allows.',
    roles: [...ORG_ADMIN_ROLE_KEYS],
  },
  {
    label: 'Uses the organization',
    description: 'Tutors, parents and students have no admin access.',
    roles: [...ORG_MEMBER_ROLE_KEYS],
  },
];

export function roleLabel(role: RoleKey) {
  return ORG_ROLE_DETAILS[role]?.label ?? role;
}

export function permissionLabel(permission: OrgPermissionKey) {
  return ORG_PERMISSION_DETAILS[permission]?.label ?? permission;
}

/** Badge styling per role: admin tiers stand out, members stay quiet. */
export function roleBadgeVariant(role: RoleKey): 'default' | 'secondary' | 'outline' {
  if (role === 'owner') return 'default';
  if (role === 'admin' || role === 'staff') return 'secondary';
  return 'outline';
}
