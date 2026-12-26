import type { ClassroomStaffTeamVM } from './staff-teams';
import type { OrgPermissionKey } from './org-access';
import type { FamilyContactRule } from './org-member-policies';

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
  accountId: string;
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
  /** Their permissions, of those in STAFF_ASSIGNMENT_PERMISSIONS. */
  permissions: OrgPermissionKey[];
  /** How many families they lead now. */
  familiesLed: number;
  /** The last day they are away (`YYYY-MM-DD`), while they are. */
  awayUntil: string | null;
};

/**
 * Who to suggest as a family's lead: of those who can answer its questions and aren't
 * away, whoever leads the fewest families, then by name. Only a suggestion: an admin
 * chooses (ADR-029 rejects assigning automatically, as capacity isn't recorded).
 */
export function suggestFamilyLead<
  T extends Pick<
    StaffCandidateVM,
    'displayName' | 'permissions' | 'familiesLed' | 'awayUntil'
  >,
>(candidates: readonly T[]): T | null {
  return (
    candidates
      .filter(
        (person) =>
          !person.awayUntil &&
          !missingStaffPermissions('family', person.permissions).length,
      )
      .sort(
        (a, b) =>
          a.familiesLed - b.familiesLed || a.displayName.localeCompare(b.displayName),
      )[0] ?? null
  );
}

export type StaffAssignmentVM = Omit<
  StaffCandidateVM,
  'accountId' | 'familiesLed' | 'awayUntil'
> & {
  role: StaffAssignmentRole;
  /** False when suspended, removed or no longer staff: others are told instead. */
  active: boolean;
  /** The last day they are away (`YYYY-MM-DD`), while they are; others are told instead. */
  awayUntil: string | null;
};

export type StaffAssignmentsResponse = {
  /** The lead first, then the team in the order it was given. */
  staff: StaffAssignmentVM[];
  /** Sent back when saving, so a save made from an old view is refused. */
  version: string;
  canAssign: boolean;
  /** What families see of the lead: this target's own rule, or null for the organization's. */
  contactRule: FamilyContactRule | null;
  organizationContactRule: FamilyContactRule;
  /** A classroom's staff teams (ADR-036), whose members are also its team; empty for a family. */
  teams: ClassroomStaffTeamVM[];
  /**
   * Every active team, to choose a classroom's teams from on its own screen; null for a
   * family, or for someone who can't change them (`staff.assign`).
   */
  teamOptions: ClassroomStaffTeamVM[] | null;
};

/** `PUT /staff-assignments/contact-rule`: null goes back to the organization's rule. */
export type FamilyContactRulePayload = StaffAssignmentTarget & {
  orgId: string;
  rule: FamilyContactRule | null;
};

/** Someone who looks after a parent's family or their children's classrooms. */
export type FamilyContactVM = {
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
  /** They lead the family itself. */
  forFamily: boolean;
  /** The classrooms they lead, by title. */
  classrooms: string[];
  /** Whether a message opens a conversation with them, or support. */
  messaging: 'support' | 'direct';
  /** The last day they are away (`YYYY-MM-DD`), while they are. */
  awayUntil: string | null;
  /** Who covers meanwhile, when someone does. */
  coverName: string | null;
};

/** `GET /staff-assignments/my-contacts`, for a parent. */
export type FamilyContactsResponse = { contacts: FamilyContactVM[] };

/** Longest question a parent can send from the quick composer. */
export const FAMILY_QUESTION_MAX_LENGTH = 4000;

/**
 * `POST /staff-assignments/my-contacts/ask`: a parent's question, sent to the
 * organization's support channel, where it goes to their family's staff first.
 */
export type FamilyQuestionPayload = {
  orgId: string;
  content: string;
  /** Retrying with the same id sends the question once. */
  clientMessageId?: string;
};

export type FamilyQuestionResponse = { channelId: string; messageId: string };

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

/** `GET /staff-assignments/default-lead`: who leads families created from now on. */
export type DefaultFamilyLeadResponse = {
  /** Null when nobody is chosen, so new families need a lead. `active` as in an assignment. */
  lead: (StaffPersonVM & { active: boolean }) | null;
  canAssign: boolean;
};

/** `PUT /staff-assignments/default-lead`: null chooses nobody. */
export type DefaultFamilyLeadPayload = { orgId: string; profileId: string | null };

/** Who leads one family or classroom, for its row in a list. */
export type StaffAssignmentSummaryVM = {
  /** The family's or classroom's id. */
  targetId: string;
  lead: (StaffPersonVM & { active: boolean; awayUntil: string | null }) | null;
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
  /** The teams they look after it through (ADR-036); empty when assigned to it directly. */
  teams: string[];
};

/** Days someone is away, both included, as `YYYY-MM-DD` in their own timezone. */
export type StaffAwayPeriodVM = { id: string; from: string; to: string };

/** `POST /staff-assignments/away`: for oneself, or for others with `staff.assign`. */
export type StaffAwayPayload = {
  orgId: string;
  /** Oneself when left out. */
  accountId?: string;
  from: string;
  to: string;
};

/** What someone looks after, leads first. A list the reader may not see is null. */
export type StaffAssignedWorkVM = {
  /** Now and later, soonest first. */
  away: StaffAwayPeriodVM[];
  /** Whether the reader may hand this over, or set someone else's days away. */
  canAssign: boolean;
  families: AssignedFamilyVM[] | null;
  classrooms: AssignedClassroomVM[] | null;
};

/** `GET /staff-assignments/mine` */
export type MyAssignedWorkVM = StaffAssignedWorkVM & {
  /** Support requests they own that aren't resolved; null without the support queue. */
  openRequests: number | null;
};

export type StaffHandoverItemVM = {
  assignmentId: string;
  /** The family's or classroom's id. */
  targetId: string;
  name: string;
  role: StaffAssignmentRole;
};

/** `GET /staff-assignments/handover`: what one person has, before any of it moves. */
export type StaffHandoverVM = {
  displayName: string;
  /** Null when the reader may not see families or classrooms. */
  families: StaffHandoverItemVM[] | null;
  classrooms: StaffHandoverItemVM[] | null;
  /**
   * The open support requests they own. Only counted, as the reader may not be able to
   * read them, and never confidential ones unless the reader handles those.
   */
  requests: Array<{ id: string; familyIds: string[]; confidential: boolean }>;
};

/** `POST /staff-assignments/handover`: all of it moves, or none. */
export type StaffHandoverPayload = {
  orgId: string;
  accountId: string;
  toProfileId: string;
  assignmentIds: string[];
  requestIds: string[];
};

export type StaffHandoverResult = {
  families: number;
  classrooms: number;
  requests: number;
};
