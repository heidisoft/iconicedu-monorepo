import type { OrgPermissionKey } from './org-access';

/**
 * Dedicated staff (ADR-029): the people who look after a family or a classroom. An
 * assignment says who is responsible and never what someone may see or do.
 */
export type StaffAssignmentRole = 'lead' | 'team';

export type StaffAssignmentTargetKind = 'family' | 'classroom';

/** Exactly one of the two. */
export type StaffAssignmentTarget =
  | { familyId: string; learningSpaceId?: undefined }
  | { learningSpaceId: string; familyId?: undefined };

export const STAFF_ASSIGNMENT_TEAM_MAX = 20;

/**
 * What someone needs to act on each kind of work. Someone without one can still be
 * assigned, but the work that needs it goes to other people.
 */
export const STAFF_ASSIGNMENT_PERMISSIONS = {
  family: ['support.answer'],
  classroom: ['messages.view', 'classrooms.attendance'],
} as const satisfies Record<StaffAssignmentTargetKind, readonly OrgPermissionKey[]>;

/** The permissions someone lacks for the work of a family or classroom. */
export function missingStaffPermissions(
  kind: StaffAssignmentTargetKind,
  permissions: readonly string[],
): OrgPermissionKey[] {
  return STAFF_ASSIGNMENT_PERMISSIONS[kind].filter((key) => !permissions.includes(key));
}

export type StaffCandidateVM = {
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
  /** Their permissions, of those in STAFF_ASSIGNMENT_PERMISSIONS. */
  permissions: OrgPermissionKey[];
};

export type StaffAssignmentVM = StaffCandidateVM & {
  role: StaffAssignmentRole;
  /** False when suspended, removed or no longer staff: others are told instead. */
  active: boolean;
};

export type StaffAssignmentsResponse = {
  /** The lead first, then the team in the order it was given. */
  staff: StaffAssignmentVM[];
  /** Sent back when saving, so a save made from an old view is refused. */
  version: string;
  canAssign: boolean;
};

/** Everyone who looks after one family or classroom, replacing who did. */
export type StaffAssignmentsSavePayload = StaffAssignmentTarget & {
  orgId: string;
  leadProfileId: string | null;
  teamProfileIds: string[];
  version: string;
};

export type StaffPersonVM = Pick<
  StaffCandidateVM,
  'profileId' | 'displayName' | 'avatarUrl'
>;

/** Who leads one family or classroom, for its row in a list. */
export type StaffAssignmentSummaryVM = {
  /** The family's or classroom's id. */
  targetId: string;
  lead: (StaffPersonVM & { active: boolean }) | null;
  /** The reader's own part, when they have one. */
  mine: StaffAssignmentRole | null;
};

/** `GET /staff-assignments/summary`: those with a lead, or with the reader on their team. */
export type StaffAssignmentSummaryResponse = { targets: StaffAssignmentSummaryVM[] };

/** Which families or classrooms a list shows by who looks after them. */
export const STAFF_LIST_VIEWS = ['mine', 'needs-lead'] as const;
export type StaffListView = (typeof STAFF_LIST_VIEWS)[number];

export function isStaffListView(value: unknown): value is StaffListView {
  return (STAFF_LIST_VIEWS as readonly unknown[]).includes(value);
}

/**
 * Whether a family or classroom belongs in a view. A lead who can't act now (suspended, or
 * no longer staff) counts as none.
 */
export function inStaffListView(
  summary: Pick<StaffAssignmentSummaryVM, 'lead' | 'mine'> | null | undefined,
  view: StaffListView,
): boolean {
  return view === 'mine' ? Boolean(summary?.mine) : !summary?.lead?.active;
}

export type AssignedFamilyVM = {
  familyId: string;
  displayName: string;
  role: StaffAssignmentRole;
  guardians: Array<{ accountId: string; displayName: string }>;
};

export type AssignedClassroomVM = {
  learningSpaceId: string;
  title: string;
  subject: string | null;
  role: StaffAssignmentRole;
  /** Its conversation; null when the reader may not open it. */
  channelId: string | null;
};

/** What someone looks after, leads first. A list the reader may not see is null. */
export type StaffAssignedWorkVM = {
  families: AssignedFamilyVM[] | null;
  classrooms: AssignedClassroomVM[] | null;
};

/** `GET /staff-assignments/mine` */
export type MyAssignedWorkVM = StaffAssignedWorkVM & {
  /** Support requests they own that aren't resolved; null without the support queue. */
  openRequests: number | null;
};
