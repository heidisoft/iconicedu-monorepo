import type { OrgPermissionKey } from '@iconicedu/shared-types';

/**
 * Which permission each admin page needs (see packages/shared-types org-access.ts).
 * Menus hide what the caller lacks; area layouts redirect; apps/api enforces.
 */
export const ADMIN_PATH_PERMISSIONS: ReadonlyArray<{
  path: string;
  permission: OrgPermissionKey;
}> = [
  { path: 'users', permission: 'users.manage' },
  { path: 'classrooms', permission: 'classrooms.view' },
  { path: 'attendance', permission: 'classrooms.attendance' },
  { path: 'spaces', permission: 'classrooms.view' },
  { path: 'channels', permission: 'channels.manage' },
  { path: 'assessments', permission: 'assessments.manage' },
  { path: 'activity', permission: 'activity.view' },
  { path: 'billing', permission: 'billing.manage' },
  { path: 'tools', permission: 'settings.manage' },
  { path: 'settings/general', permission: 'settings.manage' },
  { path: 'settings/subjects', permission: 'settings.manage' },
  { path: 'settings/messaging', permission: 'settings.manage' },
  { path: 'settings/activity', permission: 'settings.manage' },
  { path: 'settings/roles', permission: 'roles.manage' },
  { path: 'settings/payments', permission: 'billing.manage' },
];

/** Admin landing pages in sidebar order, for sending someone to the first they may open. */
const LANDING_ORDER = [
  'users',
  'classrooms',
  'channels',
  'assessments',
  'activity',
  'settings/general',
  'settings/roles',
  'settings/payments',
] as const;

export type AdminPermissionCheck = (permission: OrgPermissionKey) => boolean;

/**
 * A permission check for menus. With no access on record (the API could not be
 * reached) it allows everything: the API still refuses what the caller may not do.
 */
export function adminPermissionCheck(
  permissions: readonly OrgPermissionKey[] | null | undefined,
): AdminPermissionCheck {
  if (!permissions) return () => true;
  const granted = new Set(permissions);
  return (permission) => granted.has(permission);
}

export function permissionForAdminPath(path: string): OrgPermissionKey | null {
  return ADMIN_PATH_PERMISSIONS.find((entry) => entry.path === path)?.permission ?? null;
}

/** The first admin page the caller may open, or null when they may open none. */
export function firstAdminHref(
  basePath: string,
  can: AdminPermissionCheck,
): string | null {
  const path = LANDING_ORDER.find((candidate) => {
    const permission = permissionForAdminPath(candidate);
    return permission ? can(permission) : false;
  });
  return path ? `${basePath}/admin/${path}` : null;
}

/** What the caller may do with classrooms, for showing or hiding each action. */
export type ClassroomActionPermissions = {
  create: boolean;
  update: boolean;
  archive: boolean;
  schedule: boolean;
};

/** Everything allowed: for callers rendered without access (tests, the API fallback). */
export const ALL_CLASSROOM_ACTIONS: ClassroomActionPermissions = {
  create: true,
  update: true,
  archive: true,
  schedule: true,
};

export function classroomActionPermissions(
  can: AdminPermissionCheck,
): ClassroomActionPermissions {
  return {
    create: can('classrooms.create'),
    update: can('classrooms.update'),
    archive: can('classrooms.archive'),
    schedule: can('classrooms.schedule'),
  };
}
