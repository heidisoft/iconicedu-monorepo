import type { DayAvailability } from '@iconicedu/shared-types/shared/availability';
import type {
  EducatorGradeEntry,
  UserProfileVM,
} from '@iconicedu/shared-types/vm/profile';
import type { ContactChannelVM } from '@iconicedu/shared-types/vm/account';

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
 * a parent's preferred currency and the account's notification contact
 * channels. Omitted keys are left unchanged.
 */
export type AdminUserSettingsInput = {
  /** The profile the currency belongs to; must be one of the account's profiles. */
  profileId?: string;
  /** ISO 4217 code, or null for the academy's currency. */
  preferredCurrency?: string | null;
  preferredContactChannels?: Array<'email' | 'sms' | 'whatsapp'>;
};

/** Accent colours a user can pick for their profile. */
export const PROFILE_THEME_KEYS = [
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose',
] as const;

/**
 * Admin edit of an account's sign-in, role, names and contact details
 * (`PUT /admin/users/:orgId/accounts/:accountId`). Optional keys left out
 * are not changed; `''` or `null` clears an optional field.
 */
export type AdminAccountUpdateInput = {
  /**
   * Sign-in email. Required for an account that can sign in; an account that
   * cannot (such as a student added by a parent) may have none.
   */
  email: string | null;
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
  primaryRole: string | null;
  roleStatus: string | null;
  bio?: string | null;
  timezone?: string | null;
  countryName?: string | null;
  /** ISO 3166-1 alpha-2, or '' to clear. Sent only when the country changes. */
  countryCode?: string | null;
  phoneE164?: string | null;
  whatsappE164?: string | null;
  locale?: string | null;
  languagesSpoken?: string[];
  themeKey?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
};

/** Fields of `AdminAccountUpdateInput` a 400 or 409 can point at, as `field` in its body. */
export type AdminAccountUpdateField = 'email' | 'phoneE164' | 'whatsappE164';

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
/** One person in the admin Users directory. */
export type AdminUserRowVM = {
  id: string;
  orgId: string;
  email?: string | null;
  phone?: string | null;
  status: 'active' | 'invited' | 'archived' | string;
  createdAt: string;
  updatedAt: string;
  lastSeenAt?: string | null;
  profileId?: string | null;
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  profileKind?: string | null;
  avatarUrl?: string | null;
  avatarSource?: string | null;
  themeKey?: string | null;
  countryName?: string | null;
  timezone?: string | null;
  primaryRole?: string | null;
  roleStatus?: string | null;
  linkedChildAccountIds?: string[];
  linkedGuardianAccountIds?: string[];
  linkedGuardianNames?: string[];
};

export type AdminUserDirectoryQuery = {
  page: number;
  pageSize: number;
  search?: string;
  /** all, active, invited or archived. */
  status?: string;
  /** all, or a profile kind. */
  role?: string;
  sortBy?: 'recently_active' | 'created';
};

/**
 * `GET /admin/users/:orgId/directory`: everyone for `users.view` by role; with it only
 * through teams, the people in the families and the tutors those teams look after.
 */
export type AdminUserDirectoryResponse = {
  rows: AdminUserRowVM[];
  total: number;
  pageCount: number;
};

/** `GET /admin/users/:orgId/accounts/:accountId/access`: what the reader may do (ADR-037). */
export type AdminUserAccessResponse = {
  /** Open the person's page: `users.view` by role, or a team with their family or them. */
  view: boolean;
  /** Edit their details: `users.update` the same way. */
  update: boolean;
  /** Change their role or approval: `users.update` from the reader's role only. */
  changeRole: boolean;
};

/** The account fields the admin person page edits. */
export type AdminUserEditorAccountVM = {
  accountId: string;
  orgId: string;
  email: string | null;
  phoneE164: string | null;
  whatsappE164: string | null;
  preferredContactChannels: ContactChannelVM[];
  primaryRole: string | null;
  roleStatus: string | null;
};

/**
 * `GET /admin/users/:orgId/accounts/:accountId/editor`: what the admin person page edits,
 * with what the reader may do. 404 when the reader may not view the person (ADR-037).
 */
export type AdminUserEditorResponse = {
  access: AdminUserAccessResponse;
  account: AdminUserEditorAccountVM;
  /** With its child, tutor or staff details; no presence or notification settings. */
  profile: UserProfileVM | null;
};

export type AdminUserFamilyResponse = {
  guardians: AdminFamilyMemberVM[];
  children: AdminFamilyMemberVM[];
};

/** An admin's invite or login link for someone (`/admin/users/:orgId/invites`). */
export type AdminInviteInput = {
  email: string;
  profileKind: 'guardian' | 'staff' | 'educator' | 'child';
  mode?: 'invite' | 'link';
  linkType?: 'invite' | 'magiclink';
  intent?: 'login' | 'get-started';
  redirectTo?: string | null;
  /** The web origin the admin is on: the default redirect goes back there. */
  redirectBaseUrl: string;
};

/** For someone already in the directory (`…/accounts/:accountId/invite`). */
export type AdminAccountInviteInput = Omit<AdminInviteInput, 'email' | 'profileKind'> & {
  profileKind?: AdminInviteInput['profileKind'];
};

export type AdminInviteResultVM = {
  email: string;
  inviteUrl: string;
  actionLink?: string | null;
  /** False when the email already had a sign-in, so a login link was made instead. */
  emailSent: boolean;
  alreadyRegistered?: boolean;
};
