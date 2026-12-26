import { InternalServerErrorException } from '@nestjs/common';
import type {
  AccountRow,
  AdminUserEditorAccountVM,
  ChildProfileVM,
  EducatorProfileVM,
  GradeLevel,
  ProfileRow,
  StaffProfileVM,
  UserProfileVM,
} from '@iconicedu/shared-types';
import { parseGradeLevel } from '@iconicedu/shared-types';
import type { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { withPrivateDetails } from '@iconicedu/api/lib/profile/private-details';
import {
  formatDisplayName,
  resolveAvatarSource,
  resolveThemeKey,
} from '@iconicedu/api/modules/profiles/profiles.service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

const ACCOUNT_SELECT =
  'id, org_id, email, phone_e164, whatsapp_e164, preferred_contact_channels, primary_role, role_status, active_profile_id';

const PROFILE_SELECT = [
  'id',
  'org_id',
  'account_id',
  'kind',
  'display_name',
  'first_name',
  'last_name',
  'bio',
  'avatar_source',
  'avatar_url',
  'avatar_seed',
  'avatar_updated_at',
  'timezone',
  'locale',
  'preferred_currency',
  'languages_spoken',
  'status',
  'country_code',
  'country_name',
  'region',
  'ui_theme_key',
  'created_at',
  'updated_at',
].join(', ');

type EditorAccountRow = Pick<
  AccountRow,
  | 'id'
  | 'org_id'
  | 'email'
  | 'phone_e164'
  | 'whatsapp_e164'
  | 'preferred_contact_channels'
  | 'active_profile_id'
> & { primary_role: string | null; role_status: string | null };

function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new InternalServerErrorException('Unable to load the person');
  return result.data;
}

/** The person's profile in this organization: the active one, else the newest. */
async function loadProfileRow(
  supabase: ServiceClient,
  account: EditorAccountRow,
): Promise<ProfileRow | null> {
  if (account.active_profile_id) {
    const active = must(
      await supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('id', account.active_profile_id)
        .eq('account_id', account.id)
        .eq('org_id', account.org_id)
        .is('deleted_at', null)
        .maybeSingle<ProfileRow>(),
    );
    if (active) return active;
  }
  return must(
    await supabase
      .from('profiles')
      .select(PROFILE_SELECT)
      .eq('account_id', account.id)
      .eq('org_id', account.org_id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle<ProfileRow>(),
  );
}

function baseProfileOf(
  row: ProfileRow,
  accountEmail: string | null,
): Omit<UserProfileVM, 'kind'> {
  return {
    ids: { id: row.id, orgId: row.org_id, accountId: row.account_id },
    profile: {
      displayName: formatDisplayName(row),
      email: accountEmail,
      firstName: row.first_name,
      lastName: row.last_name,
      bio: row.bio,
      avatar: {
        source: resolveAvatarSource(row.avatar_source),
        url: row.avatar_url,
        seed: row.avatar_seed,
        updatedAt: row.avatar_updated_at,
      },
    },
    prefs: {
      timezone: row.timezone ?? 'UTC',
      locale: row.locale,
      preferredCurrency: row.preferred_currency ?? null,
      languagesSpoken: row.languages_spoken,
      notificationDefaults: null,
      notificationScopedDefaults: null,
    },
    presence: null,
    status: row.status ?? undefined,
    accountEmail,
    location: {
      countryCode: row.country_code,
      countryName: row.country_name,
      region: row.region,
      city: row.city,
      postalCode: row.postal_code,
    },
    meta: { createdAt: row.created_at, updatedAt: row.updated_at },
    ui: { themeKey: resolveThemeKey(row.ui_theme_key ?? null) },
  };
}

function gradeOf(row: {
  grade_id: string;
  grade_label: string | null;
}): GradeLevel | null {
  return (
    parseGradeLevel(row.grade_id) ?? parseGradeLevel(row.grade_label ?? row.grade_id)
  );
}

async function childProfile(
  supabase: ServiceClient,
  base: Omit<UserProfileVM, 'kind'>,
): Promise<ChildProfileVM> {
  const id = base.ids.id;
  const [child, grade] = await Promise.all([
    supabase
      .from('child_profiles')
      .select(
        'birth_year, school_name, school_year, confidence_level, interests, strengths, learning_preferences, motivation_styles, communication_styles',
      )
      .eq('profile_id', id)
      .is('deleted_at', null)
      .maybeSingle<{
        birth_year: number | null;
        school_name: string | null;
        school_year: string | null;
        confidence_level: string | null;
        interests: string[] | null;
        strengths: string[] | null;
        learning_preferences: string[] | null;
        motivation_styles: string[] | null;
        communication_styles: string[] | null;
      }>(),
    supabase
      .from('child_profile_grade_level')
      .select('grade_id, grade_label')
      .eq('profile_id', id)
      .is('deleted_at', null)
      .maybeSingle<{ grade_id: string; grade_label: string | null }>(),
  ]);
  const row = must(child);
  const gradeRow = must(grade);
  return {
    ...base,
    kind: 'child',
    gradeLevel: gradeRow ? gradeOf(gradeRow) : null,
    birthYear: row?.birth_year ?? null,
    schoolName: row?.school_name ?? null,
    schoolYear: row?.school_year ?? null,
    interests: row?.interests ?? null,
    strengths: row?.strengths ?? null,
    learningPreferences: row?.learning_preferences ?? null,
    motivationStyles: row?.motivation_styles ?? null,
    confidenceLevel: row?.confidence_level ?? null,
    communicationStyles: row?.communication_styles ?? null,
  };
}

function certificationsOf(raw: unknown): EducatorProfileVM['certifications'] {
  if (!Array.isArray(raw)) return null;
  const items = raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const record = item as Record<string, unknown>;
      const name = typeof record.name === 'string' ? record.name.trim() : '';
      if (!name) return null;
      return {
        name,
        issuer: typeof record.issuer === 'string' ? record.issuer : undefined,
        year: typeof record.year === 'number' ? record.year : undefined,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
  return items.length ? items : null;
}

async function educatorProfile(
  supabase: ServiceClient,
  base: Omit<UserProfileVM, 'kind'>,
  row: ProfileRow,
): Promise<EducatorProfileVM> {
  const id = base.ids.id;
  const list = <T>(table: string, columns: string) =>
    supabase
      .from(table)
      .select(columns)
      .eq('profile_id', id)
      .is('deleted_at', null)
      .returns<T[]>();
  const [educator, subjects, grades, tags, badges, availability] = await Promise.all([
    supabase
      .from('educator_profiles')
      .select(
        'headline, education, experience_years, certifications, joined_date, age_groups_comfortable_with, identity_verification_status, average_rating, total_reviews, featured_video_intro_url',
      )
      .eq('profile_id', id)
      .is('deleted_at', null)
      .maybeSingle<Record<string, unknown>>(),
    list<{ subject: string }>('educator_profile_subjects', 'subject'),
    list<{ grade_id: string; grade_label: string | null }>(
      'educator_profile_grade_levels',
      'grade_id, grade_label',
    ),
    list<{ tag: string }>('educator_profile_curriculum_tags', 'tag'),
    list<{ badge: string }>('educator_profile_badges', 'badge'),
    supabase
      .from('educator_availabilities')
      .select('class_types, weekly_commitment, availability')
      .eq('profile_id', id)
      .is('deleted_at', null)
      .maybeSingle<{
        class_types: NonNullable<EducatorProfileVM['availability']>['classTypes'];
        weekly_commitment: NonNullable<
          EducatorProfileVM['availability']
        >['weeklyCommitment'];
        availability: NonNullable<EducatorProfileVM['availability']>['availability'];
      }>(),
  ]);
  const e = must(educator) ?? {};
  const a = must(availability);
  const status = e.identity_verification_status;
  return {
    ...base,
    kind: 'educator',
    headline: (e.headline as string | null) ?? null,
    subjects: must(subjects)?.map((r) => r.subject) ?? null,
    gradesSupported:
      must(grades)
        ?.map(gradeOf)
        .filter((g): g is GradeLevel => Boolean(g)) ?? null,
    education: (e.education as string | null) ?? null,
    experienceYears: (e.experience_years as number | null) ?? null,
    certifications: certificationsOf(e.certifications),
    joinedDate: (e.joined_date as string | null) ?? row.created_at,
    ageGroupsComfortableWith: (e.age_groups_comfortable_with as string[] | null) ?? null,
    identityVerificationStatus:
      status === 'unverified' || status === 'pending' || status === 'verified'
        ? status
        : null,
    curriculumTags: must(tags)?.map((r) => r.tag) ?? null,
    badges: must(badges)?.map((r) => r.badge) ?? null,
    averageRating: (e.average_rating as number | null) ?? null,
    totalReviews: (e.total_reviews as number | null) ?? null,
    featuredVideoIntroUrl: (e.featured_video_intro_url as string | null) ?? null,
    availability: a
      ? {
          classTypes: a.class_types ?? null,
          weeklyCommitment: a.weekly_commitment ?? null,
          availability: a.availability ?? null,
        }
      : null,
  };
}

async function staffProfile(
  supabase: ServiceClient,
  base: Omit<UserProfileVM, 'kind'>,
): Promise<StaffProfileVM> {
  const id = base.ids.id;
  const [staff, specialties] = await Promise.all([
    supabase
      .from('staff_profiles')
      .select(
        'department, manager_staff_id, job_title, permissions_scope, weekly_availability',
      )
      .eq('profile_id', id)
      .is('deleted_at', null)
      .maybeSingle<{
        department: string | null;
        manager_staff_id: string | null;
        job_title: string | null;
        permissions_scope: string | null;
        weekly_availability: StaffProfileVM['weeklyAvailability'];
      }>(),
    supabase
      .from('staff_profile_specialties')
      .select('specialty')
      .eq('profile_id', id)
      .is('deleted_at', null)
      .returns<Array<{ specialty: string }>>(),
  ]);
  const row = must(staff);
  const scope = row?.permissions_scope;
  return {
    ...base,
    kind: 'staff',
    department: row?.department ?? null,
    managerStaffId: row?.manager_staff_id ?? null,
    jobTitle: row?.job_title ?? null,
    permissionsScope:
      scope === 'limited' || scope === 'standard' || scope === 'elevated' ? scope : null,
    specialties: must(specialties)?.map((r) => r.specialty) ?? null,
    weeklyAvailability: row?.weekly_availability ?? null,
  };
}

/**
 * What the admin person page edits: the account's contact and role fields and the profile
 * with its child, tutor or staff details. No presence, notification settings or invites;
 * the page doesn't show them. The caller has already checked the reader may view them.
 */
export async function loadAdminUserEditor(
  supabase: ServiceClient,
  orgId: string,
  accountId: string,
): Promise<{ account: AdminUserEditorAccountVM; profile: UserProfileVM | null } | null> {
  const account = must(
    await supabase
      .from('accounts')
      .select(ACCOUNT_SELECT)
      .eq('id', accountId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<EditorAccountRow>(),
  );
  if (!account) return null;
  const profileRow = await loadProfileRow(supabase, account);
  // Staff read the person's city and postal code with the service role.
  const row = profileRow ? (await withPrivateDetails(supabase, [profileRow]))[0]! : null;
  const base = row ? baseProfileOf(row, account.email ?? null) : null;
  let profile: UserProfileVM | null = null;
  if (row && base) {
    if (row.kind === 'child') profile = await childProfile(supabase, base);
    else if (row.kind === 'educator')
      profile = await educatorProfile(supabase, base, row);
    else if (row.kind === 'staff') profile = await staffProfile(supabase, base);
    // The page edits no guardian details; joinedDate is when the profile was made.
    else if (row.kind === 'guardian')
      profile = { ...base, kind: 'guardian', joinedDate: row.created_at };
    else profile = { ...base, kind: 'system' };
  }
  return {
    account: {
      accountId: account.id,
      orgId: account.org_id,
      email: account.email ?? null,
      phoneE164: account.phone_e164 ?? null,
      whatsappE164: account.whatsapp_e164 ?? null,
      preferredContactChannels: (account.preferred_contact_channels as
        | AdminUserEditorAccountVM['preferredContactChannels']
        | null) ?? ['email'],
      primaryRole: account.primary_role,
      roleStatus: account.role_status,
    },
    profile,
  };
}
