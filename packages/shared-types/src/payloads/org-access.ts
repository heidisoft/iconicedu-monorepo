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
  'classrooms.view',
  'classrooms.create',
  'classrooms.update',
  'classrooms.archive',
  'classrooms.schedule',
  'classrooms.attendance',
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
  'classrooms.view': {
    label: 'View classrooms',
    description: 'Open the classrooms list and each classroom’s details.',
  },
  'classrooms.create': {
    label: 'Create classrooms',
    description: 'Add classrooms, issue tutor booking codes and retry provisioning.',
  },
  'classrooms.update': {
    label: 'Edit classrooms',
    description: 'Change a classroom’s details, participants and settings.',
  },
  'classrooms.archive': {
    label: 'Archive and delete classrooms',
    description: 'Archive, restore and permanently delete classrooms.',
  },
  'classrooms.schedule': {
    label: 'Change schedules',
    description:
      'Set recurring schedules, reschedule, cancel or split sessions, and manage closures.',
  },
  'classrooms.attendance': {
    label: 'Attendance',
    description: 'See and correct attendance and session quality reports.',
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

/**
 * Admin areas, as the roles matrix groups them. An area with several permissions
 * has a `view` permission that every other permission in it needs.
 */
export const ORG_PERMISSION_AREAS = [
  { id: 'users', label: 'Users & families', permissions: ['users.manage'] },
  {
    id: 'classrooms',
    label: 'Classrooms',
    view: 'classrooms.view',
    permissions: [
      'classrooms.view',
      'classrooms.create',
      'classrooms.update',
      'classrooms.archive',
      'classrooms.schedule',
      'classrooms.attendance',
    ],
  },
  { id: 'channels', label: 'Channels', permissions: ['channels.manage'] },
  { id: 'assessments', label: 'Assessments', permissions: ['assessments.manage'] },
  { id: 'activity', label: 'Job activity', permissions: ['activity.view'] },
  { id: 'settings', label: 'Organization settings', permissions: ['settings.manage'] },
  { id: 'roles', label: 'Roles & permissions', permissions: ['roles.manage'] },
  { id: 'billing', label: 'Billing', permissions: ['billing.manage'] },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  view?: OrgPermissionKey;
  permissions: readonly OrgPermissionKey[];
}>;

/** The `view` permission a permission needs, if its area has one. */
export function requiredViewPermission(
  permission: OrgPermissionKey,
): OrgPermissionKey | null {
  for (const area of ORG_PERMISSION_AREAS) {
    if (!('view' in area)) continue;
    if ((area.permissions as readonly string[]).includes(permission)) {
      return area.view === permission ? null : area.view;
    }
  }
  return null;
}

/**
 * Keys stored before an area was split, and what they now mean. Stored permission
 * lists are rewritten by migration; this keeps any written meanwhile working.
 */
export const LEGACY_PERMISSION_ALIASES: Record<string, readonly OrgPermissionKey[]> = {
  'classrooms.manage': ORG_PERMISSION_AREAS[1].permissions,
};

/**
 * What a custom role, or an organization's Admin or Staff role, may switch on.
 * Roles & permissions and billing stay fixed: owners keep control of both.
 */
export const CUSTOM_ROLE_PERMISSION_KEYS = ORG_PERMISSION_KEYS.filter(
  (key): key is Exclude<OrgPermissionKey, 'roles.manage' | 'billing.manage'> =>
    key !== 'roles.manage' && key !== 'billing.manage',
);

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
  staff: ['users.manage', ...ORG_PERMISSION_AREAS[1].permissions, 'channels.manage'],
  educator: [],
  guardian: [],
  child: [],
};

/** Built-in roles an organization may change: Owner always holds everything. */
export const EDITABLE_BUILTIN_ROLE_KEYS = [
  'admin',
  'staff',
] as const satisfies readonly RoleKey[];

export type EditableBuiltinRoleKey = (typeof EDITABLE_BUILTIN_ROLE_KEYS)[number];

/** An organization's own permission set for a built-in role, replacing the default. */
export type BuiltinRoleOverrides = Partial<
  Record<EditableBuiltinRoleKey, readonly string[] | null>
>;

export function isEditableBuiltinRoleKey(
  value: unknown,
): value is EditableBuiltinRoleKey {
  return (EDITABLE_BUILTIN_ROLE_KEYS as readonly unknown[]).includes(value);
}

export function isCustomRolePermissionKey(
  value: unknown,
): value is CustomRolePermissionKey {
  return (CUSTOM_ROLE_PERMISSION_KEYS as readonly unknown[]).includes(value);
}

/**
 * Keeps only known switchable keys, in catalogue order, without duplicates. Legacy
 * keys expand to what they now mean, and any action brings its area's `view` with it.
 */
export function normalizeCustomRolePermissions(
  values: unknown,
): CustomRolePermissionKey[] {
  const list = new Set<string>();
  (Array.isArray(values) ? values : []).forEach((value) => {
    if (typeof value !== 'string') return;
    (LEGACY_PERMISSION_ALIASES[value] ?? [value]).forEach((key) => list.add(key));
  });
  list.forEach((key) => {
    const view = isCustomRolePermissionKey(key) ? requiredViewPermission(key) : null;
    if (view) list.add(view);
  });
  return CUSTOM_ROLE_PERMISSION_KEYS.filter((key) => list.has(key));
}

/**
 * Ticks or unticks one switchable permission. Ticking an action also ticks its area's
 * `view`; unticking `view` unticks every action in the area, which needs it.
 */
export function setPermission(
  current: readonly string[],
  permission: CustomRolePermissionKey,
  on: boolean,
): CustomRolePermissionKey[] {
  const next = new Set(normalizeCustomRolePermissions(current));
  if (on) {
    next.add(permission);
  } else {
    next.delete(permission);
    const area = ORG_PERMISSION_AREAS.find(
      (candidate) => 'view' in candidate && candidate.view === permission,
    );
    area?.permissions.forEach((key) => next.delete(key as CustomRolePermissionKey));
  }
  return normalizeCustomRolePermissions([...next]);
}

/**
 * A built-in role's permissions in one organization. Admin and Staff may be
 * customized; the fixed keys (roles & permissions, billing) keep their defaults.
 */
export function builtinRolePermissions(
  role: RoleKey,
  overrides?: BuiltinRoleOverrides | null,
): readonly OrgPermissionKey[] {
  const defaults = BUILTIN_ROLE_PERMISSIONS[role];
  const override = isEditableBuiltinRoleKey(role) ? overrides?.[role] : null;
  if (override == null) return defaults;
  const chosen = new Set<OrgPermissionKey>(normalizeCustomRolePermissions(override));
  defaults.forEach((key) => {
    if (!isCustomRolePermissionKey(key)) chosen.add(key);
  });
  return ORG_PERMISSION_KEYS.filter((key) => chosen.has(key));
}

/**
 * The permissions someone holds: the union over their roles. A custom role replaces
 * the Staff set; it never narrows Owner or Admin. An organization may change its
 * Admin and Staff sets. Billing comes from being an owner or from an owner's billing
 * grant to someone in an admin role.
 */
export function resolveOrgPermissions(input: {
  roles: readonly RoleKey[];
  customRolePermissions?: readonly string[] | null;
  builtinOverrides?: BuiltinRoleOverrides | null;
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
    builtinRolePermissions(role, input.builtinOverrides).forEach((key) =>
      granted.add(key),
    );
  }
  if (input.billingGranted && hasAdminRole) granted.add('billing.manage');
  return ORG_PERMISSION_KEYS.filter((key) => granted.has(key));
}

/** Whether a permission list allows an area at all (its `view`, or its one key). */
export function canOpenPermissionArea(
  permissions: readonly OrgPermissionKey[],
  areaId: (typeof ORG_PERMISSION_AREAS)[number]['id'],
): boolean {
  const area = ORG_PERMISSION_AREAS.find(({ id }) => id === areaId);
  if (!area) return false;
  return 'view' in area
    ? permissions.includes(area.view)
    : area.permissions.some((key) => permissions.includes(key));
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

/** Admin or Staff as this organization has set it up. */
export type OrgBuiltinRoleVM = {
  roleKey: EditableBuiltinRoleKey;
  permissions: OrgPermissionKey[];
  /** False while the role still has the default set. */
  customized: boolean;
};

export type OrgRolesOverviewResponse = {
  members: OrgRoleMemberVM[];
  customRoles: OrgCustomRoleVM[];
  builtinRoles: OrgBuiltinRoleVM[];
  primaryOwnerAccountId: string | null;
  /** What the caller may change on this page. */
  viewer: {
    accountId: string;
    canManageOwners: boolean;
    canManageAdmins: boolean;
    /** Owners may change the Admin and Staff permission sets. */
    canEditBuiltinRoles: boolean;
  };
};
