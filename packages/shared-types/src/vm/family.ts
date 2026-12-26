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
};
