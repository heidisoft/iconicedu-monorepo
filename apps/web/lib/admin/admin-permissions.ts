import {
  MODERATION_PERMISSIONS,
  REPORT_IDS,
  REPORT_PERMISSIONS,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';

/**
 * Which permission each admin page needs (see packages/shared-types org-access.ts).
 * Menus hide what the caller lacks; area layouts redirect; apps/api enforces.
 */
export const ADMIN_PATH_PERMISSIONS: ReadonlyArray<{
  path: string;
  permission: OrgPermissionKey;
  /**
   * Organization-wide pages in an area a team opens (ADR-037): only the role's permission
   * opens them.
   */
  roleOnly?: boolean;
}> = [
  { path: 'users', permission: 'users.view' },
  { path: 'classrooms', permission: 'classrooms.view' },
  { path: 'attendance', permission: 'classrooms.attendance' },
  { path: 'spaces', permission: 'classrooms.view' },
  { path: 'channels', permission: 'channels.view' },
  { path: 'assessments', permission: 'assessments.view' },
  // The test library; a team's work is its classrooms' deliveries.
  { path: 'assessments/curriculum', permission: 'assessments.view', roleOnly: true },
  { path: 'assessments/items', permission: 'assessments.view', roleOnly: true },
  { path: 'assessments/tests', permission: 'assessments.view', roleOnly: true },
  { path: 'community', permission: 'community.moderate' },
  { path: 'activity', permission: 'activity.view' },
  { path: 'billing', permission: 'billing.view' },
  { path: 'reports', permission: 'reports.view' },
  ...REPORT_IDS.filter((id) => id !== 'overview').map((id) => ({
    path: `reports/${id}`,
    permission: REPORT_PERMISSIONS[id],
  })),
  { path: 'tools', permission: 'settings.tools' },
  { path: 'settings/general', permission: 'settings.general' },
  { path: 'settings/subjects', permission: 'settings.subjects' },
  { path: 'settings/tutor-options', permission: 'tutors.options' },
  { path: 'settings/classrooms', permission: 'settings.general' },
  { path: 'settings/messaging', permission: 'settings.messaging' },
  { path: 'settings/signup', permission: 'settings.signup' },
  { path: 'settings/audit', permission: 'audit.view' },
  { path: 'settings/conversation-audit', permission: 'messages.audit' },
  { path: 'settings/activity', permission: 'settings.activity' },
  { path: 'settings/roles', permission: 'roles.manage' },
  { path: 'settings/payments', permission: 'billing.settings' },
];

/** Admin landing pages in sidebar order, for sending someone to the first they may open. */
const LANDING_ORDER = [
  'users',
  'classrooms',
  'channels',
  'assessments',
  'settings/general',
  'settings/subjects',
  'settings/tutor-options',
  'settings/classrooms',
  'settings/messaging',
  'settings/roles',
  'settings/payments',
  'activity',
  'tools',
  'settings/activity',
  'reports',
] as const;

/** Pages for member policies. */
export const MEMBER_POLICY_PATHS: ReadonlySet<string> = new Set([
  'settings/signup',
  'settings/audit',
]);

/** Settings pages in menu order, for opening Settings on the first the caller may use. */
export const SETTINGS_LANDING_ORDER = [
  'settings/general',
  'settings/subjects',
  'settings/tutor-options',
  'settings/classrooms',
  'settings/messaging',
  'settings/signup',
  'settings/roles',
  'settings/payments',
].map((path) => ({ path, permission: permissionForAdminPath(path)! }));

/**
 * System pages in menu order. Two keep their `settings/` address from before the move.
 * Auditing direct messages is in the Channels area (`channelsAreaSafetyPages`).
 */
export const SYSTEM_LANDING_ORDER = [
  'activity',
  'tools',
  'settings/activity',
  'settings/audit',
].map((path) => ({ path, permission: permissionForAdminPath(path)! }));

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
  // A moderator's role opens nothing else, so their work is where they land.
  const landing =
    path ??
    (MODERATION_PERMISSIONS.some(can)
      ? 'moderation'
      : can('community.moderate')
        ? 'community'
        : null);
  return landing ? `${basePath}/admin/${landing}` : null;
}

/** What the caller may do with classrooms, for showing or hiding each action. */
export type ClassroomActionPermissions = {
  create: boolean;
  update: boolean;
  archive: boolean;
  schedule: boolean;
};

export type UserActionPermissions = { invite: boolean; update: boolean; remove: boolean };
export type ChannelActionPermissions = {
  create: boolean;
  update: boolean;
  archive: boolean;
};
export type AssessmentActionPermissions = {
  author: boolean;
  assign: boolean;
  grade: boolean;
};
export type BillingActionPermissions = {
  view: boolean;
  operate: boolean;
  refund: boolean;
  close: boolean;
  settings: boolean;
};

/**
 * The actions the caller may take in each admin area. Server pages work it out once
 * and pass the area's part to client components, which hide the rest.
 */
export type AdminActionPermissions = {
  classrooms: ClassroomActionPermissions;
  users: UserActionPermissions;
  channels: ChannelActionPermissions;
  assessments: AssessmentActionPermissions;
  billing: BillingActionPermissions;
  /** Choosing what tutors may do themselves, and seeing their lesson counts (ADR-032). */
  tutors: { options: boolean; lessons: boolean };
};

export function adminActionPermissions(
  can: AdminPermissionCheck,
): AdminActionPermissions {
  return {
    classrooms: {
      create: can('classrooms.create'),
      update: can('classrooms.update'),
      archive: can('classrooms.archive'),
      schedule: can('classrooms.schedule'),
    },
    users: {
      invite: can('users.invite'),
      update: can('users.update'),
      remove: can('users.remove'),
    },
    channels: {
      create: can('channels.create'),
      update: can('channels.update'),
      archive: can('channels.archive'),
    },
    assessments: {
      author: can('assessments.author'),
      assign: can('assessments.assign'),
      grade: can('assessments.grade'),
    },
    billing: {
      view: can('billing.view'),
      operate: can('billing.operate'),
      refund: can('billing.refund'),
      close: can('billing.close'),
      settings: can('billing.settings'),
    },
    tutors: {
      options: can('tutors.options'),
      // The API counts a tutor's lessons for staff with the tutors report.
      lessons: can('reports.view') && can('reports.tutors'),
    },
  };
}

/** Everything allowed: for components rendered without access (tests, the API fallback). */
export const ALL_ADMIN_ACTIONS = adminActionPermissions(() => true);
export const ALL_CLASSROOM_ACTIONS = ALL_ADMIN_ACTIONS.classrooms;
