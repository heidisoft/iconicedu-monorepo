import type { DayAvailability } from '@iconicedu/shared-types/shared/availability';
import type { EducatorGradeEntry } from '@iconicedu/shared-types/vm/profile';

/**
 * Role-specific profile details an org admin edits for another user.
 * Sent to `PUT /admin/users/:orgId/profiles/:profileId/details`; `kind` must match the profile.
 * Each variant mirrors the fields that role edits in their own profile settings.
 */
export type AdminStudentDetailsInput = {
  kind: 'child';
  birthYear?: number | null;
  schoolName?: string | null;
  schoolYear?: string | null;
  gradeLevel?: string | null;
  interests?: string[];
  strengths?: string[];
  learningPreferences?: string[];
  motivationStyles?: string[];
  communicationStyles?: string[];
  confidenceLevel?: string | null;
};

export type AdminTutorDetailsInput = {
  kind: 'educator';
  details?: {
    headline?: string | null;
    subjects: string[];
    gradeLevels: EducatorGradeEntry[];
    featuredVideoIntroUrl?: string | null;
    education?: string | null;
    experienceYears?: number | null;
    certifications?: string[];
    ageGroups?: string[];
    curriculumTags?: string[];
  };
  availability?: {
    classTypes: string[];
    weeklyCommitment: number;
    availability: DayAvailability;
  };
};

export type AdminStaffDetailsInput = {
  kind: 'staff';
  jobTitle?: string | null;
  department?: string | null;
  specialties?: string[];
  weeklyAvailability?: DayAvailability | null;
};

export type AdminProfileDetailsInput =
  | AdminStudentDetailsInput
  | AdminTutorDetailsInput
  | AdminStaffDetailsInput;

export type AdminProfileDetailsResponse = { success: true };

/**
 * Admin edit of the settings a user otherwise changes only for themselves:
 * the profile's preferred currency for estimates and the account's
 * notification contact channels. Omitted keys are left unchanged.
 */
export type AdminUserSettingsInput = {
  /** The profile the currency belongs to; must be one of the account's profiles. */
  profileId?: string;
  /** ISO 4217 code, or null for no estimates. */
  preferredCurrency?: string | null;
  preferredContactChannels?: Array<'email' | 'sms' | 'whatsapp'>;
};

/** A parent/guardian or child linked to the account an admin is viewing. */
export type AdminFamilyMemberVM = {
  accountId: string;
  profileId: string | null;
  displayName: string;
  email: string | null;
  /** Relation recorded on the family link, e.g. "guardian" or "parent". */
  relation: string;
};

/** `GET /admin/users/:orgId/accounts/:accountId/family` */
export type AdminUserFamilyResponse = {
  guardians: AdminFamilyMemberVM[];
  children: AdminFamilyMemberVM[];
};
