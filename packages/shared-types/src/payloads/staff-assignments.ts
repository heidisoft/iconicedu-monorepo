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
