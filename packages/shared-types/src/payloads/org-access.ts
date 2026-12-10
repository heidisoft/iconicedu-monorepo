import type { RoleKey } from '../vm/roles';

/**
 * Organization roles and permissions, modelled on Slack's owner/admin/member tiers and
 * Brightbean's built-in role matrices with org-defined custom roles.
 *
 * - Roles (`user_roles.role_key`) say who someone is: owner, admin and staff run the
 *   organization; tutors (educator), parents (guardian) and students (child) use it.
 * - Permissions say which admin areas someone may manage. Built-in roles carry a fixed
 *   set; a custom role replaces the built-in Staff set for the staff member it is
 *   given to.
 * - Billing is never part of a role: owners have it, and anyone else needs a billing
 *   grant from an owner (`org_billing_staff`), which is audited.
 */
export const ORG_PERMISSION_KEYS = [
  'users.manage',
  'classrooms.manage',
  'channels.manage',
  'assessments.manage',
  'activity.view',
  'settings.manage',
  'roles.manage',
  'billing.manage',
] as const;

export type OrgPermissionKey = (typeof ORG_PERMISSION_KEYS)[number];

export const ORG_PERMISSION_DETAILS: Record<
  OrgPermissionKey,
  { label: string; description: string }
> = {
  'users.manage': {
    label: 'Users & families',
    description: 'Invite people, edit profiles and manage families.',
  },
  'classrooms.manage': {
    label: 'Classrooms',
    description: 'Create and run classrooms, sessions and attendance.',
  },
  'channels.manage': {
    label: 'Channels',
    description: 'Create, edit and archive channels and direct messages.',
  },
  'assessments.manage': {
    label: 'Assessments',
    description: 'Build tests, send deliveries and grade results.',
  },
  'activity.view': {
    label: 'Job activity',
    description: 'See background job runs and meeting quality reports.',
  },
  'settings.manage': {
    label: 'Organization settings',
    description: 'Change general settings, subjects, activity controls and tools.',
  },
  'roles.manage': {
    label: 'Roles & permissions',
    description: 'Assign roles and manage custom roles.',
  },
  'billing.manage': {
    label: 'Billing',
    description: 'Billing operations and payment settings. Granted by an owner.',
  },
};

/** What a custom role may switch on. Roles and billing stay with owners and admins. */
export const CUSTOM_ROLE_PERMISSION_KEYS = [
  'users.manage',
  'classrooms.manage',
  'channels.manage',
  'assessments.manage',
  'activity.view',
  'settings.manage',
] as const satisfies readonly OrgPermissionKey[];

export type CustomRolePermissionKey = (typeof CUSTOM_ROLE_PERMISSION_KEYS)[number];

/** Roles that run the organization, highest first. */
export const ORG_ADMIN_ROLE_KEYS = [
  'owner',
  'admin',
  'staff',
] as const satisfies readonly RoleKey[];

/** Roles that use the organization: they hold no admin permission. */
export const ORG_MEMBER_ROLE_KEYS = [
  'educator',
  'guardian',
  'child',
] as const satisfies readonly RoleKey[];

export const ORG_ROLE_DETAILS: Record<RoleKey, { label: string; description: string }> = {
  owner: {
    label: 'Owner',
    description:
      'Full control, including billing. The primary owner alone manages owners.',
  },
  admin: {
    label: 'Admin',
    description:
      'Manages everything except billing and owners. Owners can grant billing.',
  },
  staff: {
    label: 'Staff',
    description:
      'Day-to-day running: people, classrooms and channels. A custom role can change this.',
  },
  educator: {
    label: 'Tutor',
    description: 'Teaches their classrooms. No admin access.',
  },
  guardian: {
    label: 'Parent',
    description: 'Looks after their family, bookings and billing. No admin access.',
  },
  child: {
    label: 'Student',
    description: 'Joins their classes and channels. No admin access.',
  },
};

const NON_BILLING = ORG_PERMISSION_KEYS.filter((key) => key !== 'billing.manage');

/** Built-in permission sets. */
export const BUILTIN_ROLE_PERMISSIONS: Record<RoleKey, readonly OrgPermissionKey[]> = {
  owner: ORG_PERMISSION_KEYS,
  admin: NON_BILLING,
  staff: ['users.manage', 'classrooms.manage', 'channels.manage'],
  educator: [],
  guardian: [],
  child: [],
};

export function isCustomRolePermissionKey(
  value: unknown,
): value is CustomRolePermissionKey {
  return (CUSTOM_ROLE_PERMISSION_KEYS as readonly unknown[]).includes(value);
}

/** Keeps only known custom-role keys, in catalogue order, without duplicates. */
export function normalizeCustomRolePermissions(
  values: unknown,
): CustomRolePermissionKey[] {
  const list = Array.isArray(values) ? values : [];
  return CUSTOM_ROLE_PERMISSION_KEYS.filter((key) => list.includes(key));
}

/**
 * The permissions someone holds: the union over their roles. A custom role replaces
 * the built-in Staff set; it never narrows Owner or Admin. Billing comes from being an
 * owner or from an owner's billing grant to someone in an admin role.
 */
export function resolveOrgPermissions(input: {
  roles: readonly RoleKey[];
  customRolePermissions?: readonly string[] | null;
  billingGranted?: boolean;
}): OrgPermissionKey[] {
  const granted = new Set<OrgPermissionKey>();
  const hasAdminRole = input.roles.some((role) =>
    (ORG_ADMIN_ROLE_KEYS as readonly RoleKey[]).includes(role),
  );

  for (const role of input.roles) {
    if (role === 'staff' && input.customRolePermissions != null) {
      normalizeCustomRolePermissions(input.customRolePermissions).forEach((key) =>
        granted.add(key),
      );
      continue;
    }
    BUILTIN_ROLE_PERMISSIONS[role]?.forEach((key) => granted.add(key));
  }
  if (input.billingGranted && hasAdminRole) granted.add('billing.manage');
  return ORG_PERMISSION_KEYS.filter((key) => granted.has(key));
}

/** The caller's own access, for menus and page guards. The API enforces it. */
export type OrgAccessVM = {
  orgId: string;
  accountId: string;
  roles: RoleKey[];
  isPrimaryOwner: boolean;
  customRole: { id: string; name: string } | null;
  permissions: OrgPermissionKey[];
};

export type OrgCustomRoleVM = {
  id: string;
  name: string;
  description: string | null;
  permissions: CustomRolePermissionKey[];
  memberCount: number;
  updatedAt: string;
};

export type OrgCustomRoleInput = {
  name: string;
  description?: string | null;
  permissions: CustomRolePermissionKey[];
};

export type OrgRoleMemberVM = {
  accountId: string;
  displayName: string;
  email: string | null;
  profileKind: string | null;
  roles: RoleKey[];
  isPrimaryOwner: boolean;
  customRoleId: string | null;
  billingGranted: boolean;
  permissions: OrgPermissionKey[];
};

export type OrgRolesOverviewResponse = {
  members: OrgRoleMemberVM[];
  customRoles: OrgCustomRoleVM[];
  primaryOwnerAccountId: string | null;
  /** What the caller may change on this page. */
  viewer: {
    accountId: string;
    canManageOwners: boolean;
    canManageAdmins: boolean;
  };
};
