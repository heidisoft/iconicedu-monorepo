import {
  requiredViewPermission,
  type OrgAccessVM,
  type OrgPermissionKey,
} from './org-access';
import type { SupportRequestCategory } from './support-requests';

/**
 * Staff teams (ADR-036): named groups of staff that look after classrooms,
 * families and tutors. A team's members count as each of its classrooms' and
 * families' team; the classroom and family keep their own lead (ADR-029). A
 * support category can be sent to a team (§9). ADR-037: a team can also hold permissions
 * that apply only to what it looks after (STAFF_TEAM_ACTIVE_PERMISSION_KEYS are in use).
 */

export const STAFF_TEAM_NAME_MAX = 80;
export const STAFF_TEAM_DESCRIPTION_MAX = 500;
export const STAFF_TEAM_MEMBERS_MAX = 50;
export const STAFF_TEAM_CLASSROOMS_MAX = 200;
export const STAFF_TEAM_FAMILIES_MAX = 500;
export const STAFF_TEAM_TUTORS_MAX = 200;

/**
 * The permissions a team can give its members on what it looks after (ADR-037 §3): only
 * ones that make sense on one record. The database checks the same list.
 */
export const STAFF_TEAM_GRANTABLE_PERMISSION_KEYS = [
  'classrooms.view',
  'classrooms.update',
  'classrooms.schedule',
  'classrooms.attendance',
  'messages.view',
  'messages.post',
  'messages.moderate',
  'support.answer',
  'users.view',
  'users.update',
  'assessments.view',
  'assessments.assign',
  'assessments.grade',
  'sessions.host',
  'billing.view',
  'billing.operate',
  'billing.refund',
] as const satisfies readonly OrgPermissionKey[];

export type StaffTeamPermissionKey =
  (typeof STAFF_TEAM_GRANTABLE_PERMISSION_KEYS)[number];

export function isStaffTeamPermissionKey(
  value: unknown,
): value is StaffTeamPermissionKey {
  return (STAFF_TEAM_GRANTABLE_PERMISSION_KEYS as readonly unknown[]).includes(value);
}

/**
 * ADR-037 §8: the team permissions that open an area (the classroom pages, the Users
 * pages for the people in a team's families and its tutors, the support queue for the
 * requests a team answers, Billing's Families and Refunds for a team's families, and
 * Assessments' Deliveries for a team's classrooms), whose records the API and the
 * database then filter. messages.view, messages.post,
 * messages.moderate and sessions.host also hold through teams, but inside a classroom's
 * channel, where the database checks them (channel_permission_for_user); they open no
 * area, so the organization-wide moderation queue stays with the role.
 */
export const STAFF_TEAM_ACTIVE_PERMISSION_KEYS = [
  'classrooms.view',
  'classrooms.update',
  'classrooms.schedule',
  'classrooms.attendance',
  'users.view',
  'users.update',
  'support.answer',
  'billing.view',
  'billing.operate',
  'billing.refund',
  'assessments.view',
  'assessments.assign',
  'assessments.grade',
] as const satisfies readonly StaffTeamPermissionKey[];

/**
 * What opens an area, a menu entry or a button: the role's permissions, and the team
 * permissions in use. Never for a check the web app makes before writing itself: the
 * API decides record by record.
 */
export function openingPermissions(
  access: Pick<OrgAccessVM, 'permissions' | 'teamPermissions'>,
): OrgPermissionKey[] {
  const active = new Set<OrgPermissionKey>(STAFF_TEAM_ACTIVE_PERMISSION_KEYS);
  const extra = (access.teamPermissions ?? []).filter(
    (key) => active.has(key) && !access.permissions.includes(key),
  );
  return [...access.permissions, ...extra];
}

/**
 * A team's permissions as stored: each action with its area's `view` (as in roles,
 * ADR-012), in the catalogue's order, each once.
 */
export function normalizeStaffTeamPermissions(
  keys: readonly StaffTeamPermissionKey[],
): StaffTeamPermissionKey[] {
  const wanted = new Set<string>(keys);
  for (const key of keys) {
    const view = requiredViewPermission(key);
    if (view && isStaffTeamPermissionKey(view)) wanted.add(view);
  }
  return STAFF_TEAM_GRANTABLE_PERMISSION_KEYS.filter((key) => wanted.has(key));
}

export const STAFF_TEAM_KINDS = [
  'home',
  'classroom_support',
  'scheduling',
  'billing',
  'payouts',
  'custom',
] as const;

export type StaffTeamKind = (typeof STAFF_TEAM_KINDS)[number];

export function isStaffTeamKind(value: unknown): value is StaffTeamKind {
  return (STAFF_TEAM_KINDS as readonly unknown[]).includes(value);
}

/**
 * A kind is a label and the permissions a new team starts with (ADR-037 §4); they can be
 * changed after. Nothing else depends on the kind.
 */
export const STAFF_TEAM_KIND_DETAILS: Record<
  StaffTeamKind,
  { label: string; description: string; permissions: readonly StaffTeamPermissionKey[] }
> = {
  home: {
    label: 'Home pod',
    description: 'Looks after families and tutors, and the classrooms they share.',
    permissions: ['classrooms.view', 'messages.view', 'support.answer', 'users.view'],
  },
  classroom_support: {
    label: 'Classroom support',
    description: 'Takes attendance and keeps up with classroom messages.',
    permissions: [
      'classrooms.view',
      'classrooms.attendance',
      'messages.view',
      'messages.post',
    ],
  },
  scheduling: {
    label: 'Scheduling',
    description: 'Moves, cancels and sets up lessons.',
    permissions: ['classrooms.view', 'classrooms.schedule'],
  },
  billing: {
    label: 'Billing',
    description: 'Families’ invoices and payments.',
    permissions: ['users.view', 'billing.view', 'billing.operate'],
  },
  payouts: {
    label: 'Payouts',
    description: 'Tutors’ pay.',
    permissions: ['users.view', 'billing.view'],
  },
  custom: {
    label: 'Custom',
    description: 'Starts with nothing; choose what it may do.',
    permissions: [],
  },
};

export type StaffTeamMemberVM = {
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
  /** Still an owner, admin or staff member who can be assigned work. */
  active: boolean;
};

export type StaffTeamClassroomVM = {
  learningSpaceId: string;
  title: string;
  subject: string | null;
};

/** A family the team looks after, as its home team (§7). */
export type StaffTeamFamilyVM = {
  familyId: string;
  name: string;
};

/**
 * A family a team can be given, with the classrooms it is in now, so adding it can bring
 * them too (§8).
 */
export type StaffTeamFamilyOptionVM = StaffTeamFamilyVM & { classroomIds: string[] };

/** A tutor the team looks after, as their home team (§7). Never a member. */
export type StaffTeamTutorVM = {
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
};

export type StaffTeamVM = {
  id: string;
  name: string;
  description: string | null;
  members: StaffTeamMemberVM[];
  classrooms: StaffTeamClassroomVM[];
  families: StaffTeamFamilyVM[];
  tutors: StaffTeamTutorVM[];
  kind: StaffTeamKind;
  /** What members may do on what the team looks after (ADR-037). */
  permissions: StaffTeamPermissionKey[];
  /** Sent back when saving, so a save made from an old view is refused. */
  version: string;
};

/** A tutor a team can be given, with the classrooms they teach now (§8). */
export type StaffTeamTutorOptionVM = StaffTeamTutorVM & { classroomIds: string[] };

/** `GET /staff-teams?orgId=` */
export type StaffTeamsResponse = {
  /** Active teams, by name. */
  teams: StaffTeamVM[];
  /** Holds `teams.manage`: may create, rename and archive teams and change their members (ADR-037 §5). */
  canManage: boolean;
  /**
   * Holds `staff.assign`: may change what teams look after, support routing and the teams
   * new families and tutors join.
   */
  canAssign: boolean;
  /**
   * The team permissions the reader may give or take away: those their role holds, and
   * billing ones only for owners (ADR-037 §5).
   */
  grantablePermissions: StaffTeamPermissionKey[];
  /** Classrooms a team can be given; null unless the reader can assign staff. */
  classroomOptions: StaffTeamClassroomVM[] | null;
  /** Families and tutors a team can look after; null unless the reader can assign staff. */
  familyOptions: StaffTeamFamilyOptionVM[] | null;
  tutorOptions: StaffTeamTutorOptionVM[] | null;
  /** The team each support category goes to (§9), for every routable category. */
  routing: SupportCategoryRouteVM[];
  /** The team every new family joins as its home team (§11); null when none was chosen. */
  newFamilyTeamId: string | null;
  /** The team every new tutor joins as their home team (§13); null when none was chosen. */
  newTutorTeamId: string | null;
};

/** `GET /staff-teams/tutors/:profileId`: a tutor's home teams (§13). */
export type TutorTeamsResponse = {
  teams: ClassroomStaffTeamVM[];
  /** Every active team, for choosing; null unless the reader holds `staff.assign`. */
  teamOptions: ClassroomStaffTeamVM[] | null;
  canAssign: boolean;
};

/** Every category but Confidential can be sent to a team (§9). */
export type SupportRoutableCategory = Exclude<SupportRequestCategory, 'confidential'>;

export type SupportCategoryRouteVM = {
  category: SupportRoutableCategory;
  /** Null: the family's own staff, as without routing. */
  teamId: string | null;
  /**
   * ADR-037 §6: only the team's members, owners and the requester see these requests; the
   * family's home team and the role's other holders don't. Billing and Tutor pay start so.
   */
  keptToTeam: boolean;
};

/** The categories kept to their team when routed, unless the organization says otherwise. */
export const SUPPORT_KEPT_TO_TEAM_BY_DEFAULT: readonly SupportRoutableCategory[] = [
  'billing',
  'tutor_pay',
];

/** `PUT /staff-teams/routing`: the whole new list; a category left out goes nowhere. */
export type SupportRoutingSavePayload = {
  orgId: string;
  routes: SupportCategoryRouteVM[];
};

/**
 * `PUT /staff-teams/new-families` and `PUT /staff-teams/new-tutors`: the team new families
 * (§11) or new tutors (§13) join, or null for none.
 */
export type NewFamilyTeamSavePayload = {
  orgId: string;
  teamId: string | null;
};

/**
 * `POST /staff-teams` (no `version`) and `PUT /staff-teams/:teamId`. Members,
 * classrooms, families and tutors are the whole new lists.
 */
export type StaffTeamSavePayload = {
  orgId: string;
  name: string;
  description: string | null;
  memberProfileIds: string[];
  learningSpaceIds: string[];
  familyIds: string[];
  tutorProfileIds: string[];
  /** Left out: unchanged, or `custom` for a new team (ADR-037). */
  kind?: StaffTeamKind;
  /** Left out: unchanged, or none for a new team (ADR-037). */
  permissions?: StaffTeamPermissionKey[];
  version?: string;
};

/**
 * `PUT /staff-teams/classrooms/:learningSpaceId`, `/families/:familyId` and
 * `/tutors/:profileId`: the whole new list of teams that look after one classroom, family or
 * tutor. `expectedTeamIds` is the list it was changed from, so a save made from an old view
 * is refused.
 */
export type ClassroomTeamsSavePayload = {
  orgId: string;
  teamIds: string[];
  expectedTeamIds: string[];
  /**
   * For a family or tutor: also give the added teams the classrooms they are in now
   * (ADR-036 §13). Needs `classrooms.view`; ignored for a classroom.
   */
  withClassrooms?: boolean;
};

/** A team on a classroom's Dedicated staff tab. */
export type ClassroomStaffTeamVM = {
  id: string;
  name: string;
  memberCount: number;
};
