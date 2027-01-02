import type { RoleKey } from '../vm/roles';
import type { OrgAddOnKey } from '../vm/org-add-ons';

/**
 * Organization roles and permissions, modelled on Slack's owner/admin/member tiers and
 * Brightbean's built-in role matrices with org-defined custom roles.
 *
 * - Roles (`user_roles.role_key`) say who someone is: owner, admin and staff run the
 *   organization; tutors (educator), parents (guardian) and students (child) use it.
 * - Permissions say which admin areas someone may manage. Built-in roles carry a fixed
 *   set; a custom role replaces the built-in Staff set for the staff member it is
 *   given to.
 * - Billing is split like the other areas, and only owners may put billing permissions
 *   in a role. An owner's per-person billing grant (`org_billing_staff`, audited) still
 *   gives full billing access to someone in an admin role.
 */
export const ORG_PERMISSION_KEYS = [
  'users.view',
  'users.invite',
  'users.update',
  'users.remove',
  'staff.assign',
  'teams.manage',
  'tutors.options',
  'classrooms.view',
  'classrooms.create',
  'classrooms.update',
  'classrooms.archive',
  'classrooms.schedule',
  'classrooms.attendance',
  'classrooms.approve_attendance',
  'channels.view',
  'channels.create',
  'channels.update',
  'channels.archive',
  'channels.announce',
  'assessments.view',
  'assessments.author',
  'assessments.assign',
  'assessments.grade',
  'activity.view',
  'settings.general',
  'settings.signup',
  'settings.subjects',
  'settings.messaging',
  'settings.activity',
  'settings.tools',
  'messages.view',
  'messages.audit',
  'messages.post',
  'messages.moderate',
  'messages.review',
  'community.moderate',
  'support.answer',
  'support.confidential',
  'sessions.host',
  'audit.view',
  'roles.manage',
  'reports.view',
  'reports.sessions',
  'reports.people',
  'reports.enrollments',
  'reports.tutors',
  'reports.learning',
  'reports.finance',
  'reports.export',
  'billing.view',
  'billing.operate',
  'billing.refund',
  'billing.close',
  'billing.settings',
] as const;

export type OrgPermissionKey = (typeof ORG_PERMISSION_KEYS)[number];

export const ORG_PERMISSION_DETAILS: Record<
  OrgPermissionKey,
  { label: string; description: string }
> = {
  'users.view': {
    label: 'View users & families',
    description: 'Open the users and families lists and each person’s profile.',
  },
  'users.invite': {
    label: 'Invite people',
    description: 'Invite new people and resend invitations.',
  },
  'users.update': {
    label: 'Edit people',
    description: 'Change profiles, contact details, family links and user settings.',
  },
  'users.remove': {
    label: 'Remove people',
    description: 'Delete people from the organization.',
  },
  'staff.assign': {
    label: 'Assign dedicated staff',
    description:
      'Choose who looks after each family and classroom they can open. Being chosen gives no permission.',
  },
  'teams.manage': {
    label: 'Manage teams',
    description:
      'Create, edit and archive staff teams: their members, kind and what they may do. Nobody can give a team a permission they don’t hold.',
  },
  'tutors.options': {
    label: 'Choose what tutors do themselves',
    description:
      'Turn tutor self-service on or off for everyone, a subject, a tutor or a tutor in one subject.',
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
  'classrooms.approve_attendance': {
    label: 'Approve attendance',
    description:
      'Decide absences and short lessons, which sets what the family is charged, and change sessions older than three months. Opens no bills or payments. Only owners can give this.',
  },
  'channels.view': {
    label: 'View channels',
    description: 'Open the channels list and each channel’s details and members.',
  },
  'channels.create': {
    label: 'Create channels',
    description: 'Add channels.',
  },
  'channels.update': {
    label: 'Edit channels',
    description: 'Change a channel’s details, members and settings.',
  },
  'channels.archive': {
    label: 'Archive and delete channels',
    description: 'Archive, restore and delete channels.',
  },
  'channels.announce': {
    label: 'Post announcements',
    description:
      'Post in announcement channels, and in channels where only staff and managers can post.',
  },
  'assessments.view': {
    label: 'View assessments',
    description: 'Open tests, items, curriculum, deliveries and results.',
  },
  'assessments.author': {
    label: 'Write assessments',
    description: 'Create and edit tests, items and the curriculum.',
  },
  'assessments.assign': {
    label: 'Send assessments',
    description: 'Create deliveries, add participants and share links.',
  },
  'assessments.grade': {
    label: 'Grade assessments',
    description: 'Grade answers and recompute results.',
  },
  'activity.view': {
    label: 'Job activity',
    description: 'See background job runs and meeting quality reports.',
  },
  'settings.general': {
    label: 'General settings',
    description: 'Change the organization’s name, profile and general settings.',
  },
  'settings.signup': {
    label: 'Sign-up & joining',
    description:
      'Choose who may sign up, and whether they need approval or an invitation.',
  },
  'settings.subjects': {
    label: 'Subjects',
    description: 'Manage the organization’s subject catalogue.',
  },
  'settings.messaging': {
    label: 'Messaging & AI',
    description: 'Change messaging and AI assistant settings.',
  },
  'settings.activity': {
    label: 'Activity controls',
    description: 'Choose which activity is hidden from feeds.',
  },
  'settings.tools': {
    label: 'Tools',
    description: 'Run maintenance tools and background functions.',
  },
  'messages.view': {
    label: 'View all channels',
    description:
      'Read any channel without joining it. Read only. Direct messages need Audit messages.',
  },
  'messages.audit': {
    label: 'Audit messages',
    description:
      'Read any conversation and its threads for safeguarding: direct messages, group messages, classrooms and every other channel. They can flag messages for review. Read only, and each audit is recorded with a reason. Opened from the channels list, so it also needs View channels.',
  },
  'messages.post': {
    label: 'Post without joining',
    description: 'Post in classroom channels without being a member.',
  },
  'messages.moderate': {
    label: 'Moderate messages',
    description:
      'Handle reported messages, and delete or pin messages in any channel they can see. In direct messages, only a reported message can be removed.',
  },
  'messages.review': {
    label: 'Review private messages',
    description:
      'Read messages sent to only some people in channels they can see, for safeguarding. Read only.',
  },
  'community.moderate': {
    label: 'Moderate community',
    description:
      'Run community channels: read them without joining, approve or send back posts that are waiting, and publish answers. Add Moderate messages to handle reports.',
  },
  'support.answer': {
    label: 'Answer support questions',
    description:
      'See the support queue and reply to anyone’s question, except confidential ones.',
  },
  'support.confidential': {
    label: 'Handle confidential support requests',
    description:
      'See and answer confidential requests and reports, such as concerns about staff or a child’s safety. Requests also need Answer support questions.',
  },
  'sessions.host': {
    label: 'Host live sessions',
    description:
      'Join any live session in a channel they can see as a host. Tutors always host their own classes.',
  },
  'audit.view': {
    label: 'Audit log',
    description: 'See who changed roles, permissions and organization rules.',
  },
  'roles.manage': {
    label: 'Roles & permissions',
    description: 'Assign roles and manage custom roles.',
  },
  'reports.view': {
    label: 'View reports',
    description:
      'Open Reports and its overview: totals for sessions, students and tutors, without names or money.',
  },
  'reports.sessions': {
    label: 'Sessions & attendance report',
    description:
      'Completed, unconfirmed and disputed sessions, teaching hours, attendance and busy times, by classroom.',
  },
  'reports.people': {
    label: 'Students & families report',
    description:
      'Sign-ups, active and returning students, and each student’s recent activity. Also the Dedicated staff report: who looks after which families, and how fast they get a reply.',
  },
  'reports.enrollments': {
    label: 'Bookings & enrollments report',
    description: 'New and ended enrollments, booking outcomes, and cancelled lessons.',
  },
  'reports.tutors': {
    label: 'Tutors report',
    description: 'Each tutor’s sessions, hours, students and ratings. Shows no pay.',
  },
  'reports.learning': {
    label: 'Learning report',
    description: 'Assessment completion, scores, and the skills students find hardest.',
  },
  'reports.finance': {
    label: 'Finance report',
    description:
      'Money collected, lesson revenue, tutor cost, margin, refunds and unpaid balances. Only owners can give this.',
  },
  'reports.export': {
    label: 'Export reports',
    description: 'Download the tables of any report they can open as CSV files.',
  },
  'billing.view': {
    label: 'View billing',
    description:
      'Billing overview, families’ balances, bills, payments, reports and the billing audit log.',
  },
  'billing.operate': {
    label: 'Run family billing',
    description:
      'Book for families, send bills and payment requests, record payments, activate classrooms and change lessons.',
  },
  'billing.refund': {
    label: 'Refunds',
    description: 'Refund families and approve or reject refund requests.',
  },
  'billing.close': {
    label: 'Month end & payouts',
    description:
      'Issue and void monthly bills, approve tutor rates, and record tutor payouts.',
  },
  'billing.settings': {
    label: 'Payment settings',
    description: 'Payment providers, prices, rates, discounts, tax and receipts.',
  },
};

/**
 * Admin areas, as the roles matrix groups them. An area with several permissions
 * has a `view` permission that every other permission in it needs.
 */
export const ORG_PERMISSION_AREAS = [
  {
    id: 'users',
    label: 'Users & families',
    view: 'users.view',
    permissions: ['users.view', 'users.invite', 'users.update', 'users.remove'],
  },
  // Stands alone: it covers families and classrooms, each with its own view, and Staff
  // hold everything in those two areas but not this.
  {
    id: 'staffing',
    label: 'Dedicated staff',
    permissions: ['staff.assign', 'teams.manage'],
  },
  // Stands alone like staffing: it is about tutors across subjects and classrooms, and
  // Staff hold the users area without it.
  { id: 'tutor_options', label: 'Tutor options', permissions: ['tutors.options'] },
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
      'classrooms.approve_attendance',
    ],
  },
  {
    id: 'channels',
    label: 'Channels',
    view: 'channels.view',
    permissions: [
      'channels.view',
      'channels.create',
      'channels.update',
      'channels.archive',
      'channels.announce',
    ],
  },
  {
    id: 'assessments',
    label: 'Assessments',
    view: 'assessments.view',
    permissions: [
      'assessments.view',
      'assessments.author',
      'assessments.assign',
      'assessments.grade',
    ],
  },
  { id: 'activity', label: 'Job activity', permissions: ['activity.view'] },
  {
    // Each settings page stands alone: there is no settings view to build on.
    id: 'settings',
    label: 'Organization settings',
    permissions: [
      'settings.general',
      'settings.signup',
      'settings.subjects',
      'settings.messaging',
      'settings.activity',
      'settings.tools',
    ],
  },
  {
    // Each stands alone: moderating needs no view of every conversation.
    id: 'messages',
    label: 'Messages',
    permissions: [
      'messages.view',
      'messages.audit',
      'messages.post',
      'messages.moderate',
      'messages.review',
      'community.moderate',
      'support.answer',
      'support.confidential',
    ],
  },
  { id: 'sessions', label: 'Live sessions', permissions: ['sessions.host'] },
  { id: 'audit', label: 'Audit log', permissions: ['audit.view'] },
  { id: 'roles', label: 'Roles & permissions', permissions: ['roles.manage'] },
  {
    id: 'reports',
    label: 'Reports',
    view: 'reports.view',
    permissions: [
      'reports.view',
      'reports.sessions',
      'reports.people',
      'reports.enrollments',
      'reports.tutors',
      'reports.learning',
      'reports.finance',
      'reports.export',
    ],
  },
  {
    id: 'billing',
    label: 'Billing',
    view: 'billing.view',
    permissions: [
      'billing.view',
      'billing.operate',
      'billing.refund',
      'billing.close',
      'billing.settings',
    ],
  },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  view?: OrgPermissionKey;
  permissions: readonly OrgPermissionKey[];
}>;

export type OrgPermissionAreaId = (typeof ORG_PERMISSION_AREAS)[number]['id'];

/**
 * How the roles screen groups permissions. Display only: what a permission needs, and
 * what Staff and the legacy keys include, still come from ORG_PERMISSION_AREAS (so
 * listing Roles & permissions under Users doesn't put it in the Users area).
 */
export const ORG_PERMISSION_SECTIONS: ReadonlyArray<{
  id: string;
  label: string;
  permissions: readonly OrgPermissionKey[];
}> = [
  {
    id: 'users',
    label: 'Users & families',
    permissions: [
      ...areaPermissions('users'),
      'staff.assign',
      'teams.manage',
      'tutors.options',
      'roles.manage',
    ],
  },
  {
    id: 'classrooms',
    label: 'Classrooms',
    permissions: [...areaPermissions('classrooms'), 'sessions.host'],
  },
  { id: 'channels', label: 'Channels', permissions: areaPermissions('channels') },
  { id: 'messages', label: 'Messages', permissions: areaPermissions('messages') },
  {
    id: 'assessments',
    label: 'Assessments',
    permissions: areaPermissions('assessments'),
  },
  {
    id: 'settings',
    label: 'Organization settings',
    permissions: areaPermissions('settings'),
  },
  {
    id: 'logs',
    label: 'Activity & audit',
    permissions: ['activity.view', 'audit.view'],
  },
  { id: 'reports', label: 'Reports', permissions: areaPermissions('reports') },
  { id: 'billing', label: 'Billing', permissions: areaPermissions('billing') },
];

/** Every permission in an admin area. */
export function areaPermissions(
  areaId: OrgPermissionAreaId,
): readonly OrgPermissionKey[] {
  return ORG_PERMISSION_AREAS.find(({ id }) => id === areaId)?.permissions ?? [];
}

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

/** An action that builds on another one, beyond its area's `view`. */
const BUILDS_ON: Partial<Record<OrgPermissionKey, OrgPermissionKey>> = {
  'classrooms.approve_attendance': 'classrooms.attendance',
};

/**
 * Keys stored before an area was split, and what they now mean. Stored permission
 * lists are rewritten by migration; this keeps any written meanwhile working.
 */
export const LEGACY_PERMISSION_ALIASES: Record<string, readonly OrgPermissionKey[]> = {
  'users.manage': areaPermissions('users'),
  // Approving attendance came later and is an owner's to give.
  'classrooms.manage': areaPermissions('classrooms').filter(
    (key) => key !== 'classrooms.approve_attendance',
  ),
  'channels.manage': areaPermissions('channels'),
  'assessments.manage': areaPermissions('assessments'),
  'settings.manage': areaPermissions('settings'),
  // `billing.manage` is deliberately absent: no role could ever hold it, so a stored
  // copy is dropped rather than read as full billing access.
};

/**
 * Permissions the database also checks, in `public.has_org_permission`, because
 * reads and live updates are filtered by row-level security rather than by apps/api.
 * Their built-in defaults are copied into `public.builtin_role_default_permissions`;
 * change both together (a test compares them).
 */
export const DATABASE_CHECKED_PERMISSION_KEYS = [
  'channels.announce',
  'messages.view',
  'messages.audit',
  'messages.post',
  'messages.moderate',
  'messages.review',
  'community.moderate',
  'support.answer',
  'support.confidential',
  'sessions.host',
  // ADR-037: who may see a classroom without being in it (can_manage_learning_space).
  'classrooms.view',
  // ADR-037 step 3: who may read a family they aren't in (families, family_links RLS).
  'users.view',
] as const satisfies readonly OrgPermissionKey[];

export const BILLING_PERMISSION_KEYS = areaPermissions('billing');

/**
 * Permissions that show or move money: only owners may add them to a role or take
 * them away. The finance report is one, so it can't be used to see around billing, and
 * so is approving attendance, which decides whether a family is charged.
 */
export const OWNER_GRANTED_PERMISSION_KEYS: readonly OrgPermissionKey[] = [
  'classrooms.approve_attendance',
  'reports.finance',
  ...BILLING_PERMISSION_KEYS,
];

export function isOwnerGrantedPermissionKey(value: unknown): boolean {
  return (OWNER_GRANTED_PERMISSION_KEYS as readonly unknown[]).includes(value);
}

/**
 * What a custom role, or an organization's Admin or Staff role, may switch on.
 * Roles & permissions stays fixed so owners keep control; billing keys, the finance
 * report and approving attendance are switchable, but only by owners (`isOwnerGrantedPermissionKey`).
 */
export const CUSTOM_ROLE_PERMISSION_KEYS = ORG_PERMISSION_KEYS.filter(
  (key): key is Exclude<OrgPermissionKey, 'roles.manage'> => key !== 'roles.manage',
);

export type CustomRolePermissionKey = (typeof CUSTOM_ROLE_PERMISSION_KEYS)[number];

/**
 * Ready-made custom roles for common jobs. Choosing one only fills in the form: the
 * organization owns the role from then on and can change it.
 */
export const STANDARD_ROLE_TEMPLATES: ReadonlyArray<{
  id: 'moderator';
  name: string;
  description: string;
  permissions: readonly CustomRolePermissionKey[];
}> = [
  {
    id: 'moderator',
    name: 'Moderator',
    description: 'Handles reported messages and runs the community channels.',
    permissions: ['messages.moderate', 'community.moderate'],
  },
];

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
    description: 'Manages everything except billing and owners. Owners can add billing.',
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

const NON_FINANCIAL = ORG_PERMISSION_KEYS.filter(
  (key) => !isOwnerGrantedPermissionKey(key),
);

/** Built-in permission sets. */
export const BUILTIN_ROLE_PERMISSIONS: Record<RoleKey, readonly OrgPermissionKey[]> = {
  owner: ORG_PERMISSION_KEYS,
  // Admins never read conversations they weren't in, or answered support questions,
  // before these were permissions, so the defaults keep it that way; an organization
  // can tick them for its Admin role.
  // Confidential support requests are for the Owner unless the organization decides
  // otherwise (ADR-028 §9).
  admin: NON_FINANCIAL.filter(
    (key) =>
      key !== 'messages.view' &&
      key !== 'messages.audit' &&
      key !== 'support.answer' &&
      key !== 'support.confidential',
  ),
  staff: [
    ...areaPermissions('users'),
    ...areaPermissions('classrooms').filter((key) => !isOwnerGrantedPermissionKey(key)),
    ...areaPermissions('channels'),
    // Staff could already read every conversation, post in classroom channels and
    // delete anyone's message before these were permissions.
    'messages.view',
    'messages.audit',
    'messages.post',
    'messages.moderate',
    // Owner, Admin and Staff could already review private messages and host any live
    // session; only Staff answered support questions.
    'messages.review',
    'support.answer',
    'sessions.host',
    // Reports over what Staff can already look up one by one.
    'reports.view',
    'reports.sessions',
    'reports.people',
  ],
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
 * keys expand to what they now mean, and any action brings its area's `view`, and the
 * action it builds on, with it.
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
    const base = BUILDS_ON[key as OrgPermissionKey];
    if (base) list.add(base);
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
    next.forEach((key) => {
      if (BUILDS_ON[key] === permission) next.delete(key);
    });
    const area = ORG_PERMISSION_AREAS.find(
      (candidate) => 'view' in candidate && candidate.view === permission,
    );
    area?.permissions.forEach((key) => next.delete(key as CustomRolePermissionKey));
  }
  return normalizeCustomRolePermissions([...next]);
}

/**
 * A built-in role's permissions in one organization. Admin and Staff may be
 * customized; the fixed key (roles & permissions) keeps its default.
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
 * Admin and Staff sets. Billing comes from being an owner, or from a role an owner
 * gave billing permissions (the Admin or Staff set, or a custom role).
 */
export function resolveOrgPermissions(input: {
  roles: readonly RoleKey[];
  customRolePermissions?: readonly string[] | null;
  builtinOverrides?: BuiltinRoleOverrides | null;
}): OrgPermissionKey[] {
  const granted = new Set<OrgPermissionKey>();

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
  /**
   * ADR-037: keys held only through a staff team, so only on what that team looks after.
   * They open an area; the API decides record by record. Never part of `permissions`.
   */
  teamPermissions?: OrgPermissionKey[];
  /**
   * ADR-040 §8: the organization's add-ons that are on. Only the caller's own access
   * (`/org-access/:orgId/me`) carries it; read it with `hasAddOn`.
   */
  addOns?: OrgAddOnKey[];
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
  permissions: OrgPermissionKey[];
};

/** Admin or Staff as this organization has set it up. */
export type OrgBuiltinRoleVM = {
  roleKey: EditableBuiltinRoleKey;
  permissions: OrgPermissionKey[];
  /** False while the role still has the default set. */
  customized: boolean;
};

/** A team one person is on that gives them a permission (ADR-037). */
export type OrgMemberAccessTeamVM = {
  teamId: string;
  name: string;
  /** What it looks after: the permission holds only there. */
  classroomCount: number;
  familyCount: number;
  tutorCount: number;
};

/** One permission a person holds, and where it comes from. */
export type OrgMemberAccessSourceVM = {
  key: OrgPermissionKey;
  /** Held through their role, everywhere. */
  fromRole: boolean;
  /** Teams that give it, on what each looks after. Empty when the role gives it. */
  teams: OrgMemberAccessTeamVM[];
};

/** `GET /org-roles/:orgId/members/:accountId/access`: for people with `roles.manage`. */
export type OrgMemberAccessResponse = {
  accountId: string;
  roles: RoleKey[];
  customRole: { id: string; name: string } | null;
  /** A suspended account keeps its roles and teams but may use none of them. */
  suspended: boolean;
  /** In the catalogue's order. */
  permissions: OrgMemberAccessSourceVM[];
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
    /** Owners alone may add billing permissions to a role or take them away. */
    canChangeBilling: boolean;
  };
};
