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
