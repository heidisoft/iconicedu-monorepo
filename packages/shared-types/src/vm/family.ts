import type { FamilyRelation } from '@iconicedu/shared-types/shared/shared';
import type { IdsBaseVM, UUID } from '@iconicedu/shared-types/shared/shared';
import type { FamilyLinkInviteRow } from '@iconicedu/shared-types/rows/family-link-invite';
import type { StaffAssignmentSummaryVM } from '@iconicedu/shared-types/payloads/staff-assignments';

export type FamilyRelationVM = FamilyRelation;

export interface FamilyVM {
  ids: IdsBaseVM;
  displayName: string;
}

export interface FamilyLinkVM {
  ids: Omit<IdsBaseVM, 'familyId'> & { familyId: UUID };

  accounts: {
    guardianAccountId: UUID;
    childAccountId: UUID;
  };

  relation: FamilyRelationVM;

  permissionsScope?: string[] | null;
}

/** A guardian or child as the admin Families list shows them (ADR-038 phase 4f). */
export type AdminFamilyParticipantVM = {
  /** The person's account id. */
  id: UUID;
  label: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  avatarSource?: string | null;
  themeKey?: string | null;
};

export type AdminFamilyInviteSummaryVM = {
  id: UUID;
  invitedEmail?: string | null;
  invitedPhone?: string | null;
  invitedRole: FamilyLinkInviteRow['invited_role'];
  status: FamilyLinkInviteRow['status'];
  createdAt: string;
};

/** One family in `GET /admin/users/:orgId/families`, newest first. */
export type AdminFamilyRowVM = {
  familyId: UUID;
  displayName: string;
  guardians: AdminFamilyParticipantVM[];
  children: AdminFamilyParticipantVM[];
  pendingInvites: AdminFamilyInviteSummaryVM[];
  familyLinkCount: number;
  createdAt: string;
  updatedAt: string;
  /** Who leads it: null for nobody, undefined when not asked for or unknown. */
  staff?: StaffAssignmentSummaryVM | null;
  /** When it was archived (ADR-040 §1); null while it is active. */
  archivedAt: string | null;
  /** What the reader may do to this family: rename needs `users.update`, archive `users.remove`. */
  actions: AdminFamilyActionsVM;
};

/** The family row actions the reader may use, from their role or a team (ADR-037). */
export type AdminFamilyActionsVM = {
  rename: boolean;
  archive: boolean;
};

/** What a person is in a family. */
export type FamilyPersonRole = 'guardian' | 'child';

/** A person's details as the family page edits them (ADR-042 §8). */
export type AdminFamilyPersonVM = {
  accountId: UUID;
  role: FamilyPersonRole;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phoneE164: string | null;
  /** A child's grade; null for a guardian or when it isn't set. */
  gradeLevel: string | null;
  /** They sign in with their email, so it can change but not be removed. */
  signsIn: boolean;
};

/** A class one of the family's children is in. */
export type AdminFamilyClassVM = {
  classroomId: UUID;
  title: string;
  learnerName: string;
  /** Null when this family doesn't pay for it through monthly billing. */
  billingStatus: 'active' | 'paused' | 'withdrawn' | null;
  archived: boolean;
};

/**
 * `PATCH /admin/users/:orgId/families/:familyId/people/:accountId`. A field left out
 * stays as it is.
 */
export type AdminFamilyPersonUpdatePayload = {
  displayName?: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phoneE164?: string | null;
  gradeLevel?: string;
};

/**
 * `POST /admin/users/:orgId/families/:familyId/people`: adds people who are already in
 * the academy. A new guardian is linked to every child, and a new child to every
 * guardian. A family with nobody in it needs both.
 */
export type AdminFamilyAddPeoplePayload = {
  guardianId?: UUID;
  childId?: UUID;
  relation: FamilyRelationVM;
};

/**
 * `PUT /admin/users/:orgId/families/:familyId/links`: how a guardian and a child of the
 * family are related; null when that guardian doesn't look after that child.
 */
export type AdminFamilyLinkPayload = {
  guardianId: UUID;
  childId: UUID;
  relation: FamilyRelationVM | null;
};

/** The answer to a change to a family's people. */
export type AdminFamilyPeopleResult = {
  familyId: UUID;
  /** False when nothing needed to change. */
  changed: boolean;
};

/** Which families `GET /admin/users/:orgId/families` lists. */
export type AdminFamilyStatus = 'active' | 'archived';

/** `PATCH /admin/users/:orgId/families/:familyId` */
export type AdminFamilyRenamePayload = {
  displayName: string;
};

/** The answer to rename, archive and restore. */
export type AdminFamilyChangeResult = {
  familyId: UUID;
  displayName: string;
  archivedAt: string | null;
  /** False when the family was already in the state asked for. */
  changed: boolean;
};

/** One guardian–child link in a family, and how they are related. */
export type AdminFamilyLinkVM = {
  guardianId: UUID;
  childId: UUID;
  relation: FamilyRelationVM;
};

/** A family's classes and unpaid bills, as its page sums them up (ADR-040 §1). */
export type AdminFamilyBillingSummaryVM = {
  activeClasses: number;
  pausedClasses: number;
  unpaidBills: number;
  /** The earliest due date among the unpaid bills, YYYY-MM-DD. */
  nextDueDate: string | null;
};

/** `GET /admin/users/:orgId/families/:familyId`: the family page (ADR-040 §1). */
export type AdminFamilyDetailVM = AdminFamilyRowVM & {
  links: AdminFamilyLinkVM[];
  /** Null unless the reader holds `billing.view` on this family. */
  billing: AdminFamilyBillingSummaryVM | null;
  /**
   * Its people's details to edit; null when the reader may not, or while the family is
   * archived.
   */
  people: AdminFamilyPersonVM[] | null;
  classes: AdminFamilyClassVM[];
};
