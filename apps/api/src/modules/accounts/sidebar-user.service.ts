import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  parseGradeLevel,
  type AccountRow,
  type ChildProfileVM,
  type EducatorProfileVM,
  type FamilyLinkInviteRow,
  type GradeLevel,
  type GuardianProfileVM,
  type ProfileRow,
  type StaffProfileVM,
  type UserAccountVM,
  type UserProfileVM,
  type UserRoleRow,
} from '@iconicedu/shared-types';
import {
  buildAvailablePersonas,
  evaluateAddablePersonas,
  mapAccountRowToVM,
  mapBaseProfile,
  mapFamilyLinkInviteRowToVM,
  mapNotificationDefaults,
  mapNotificationScopedDefaults,
  mapProfilePresenceRowToVM,
  mapUserRoles,
  normalizeCertifications,
  normalizeIdentityVerificationStatus,
  normalizePermissionsScope,
  normalizeSessionNotesVisibility,
} from '@iconicedu/utils';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { NotificationPreferencesService } from '@iconicedu/api/modules/notification-preferences/notification-preferences.service';
import { readPrivateDetails } from '@iconicedu/api/lib/profile/private-details';
import { avatarTarget } from '@iconicedu/api/lib/profile/avatar-urls';

/* The same columns the web read (apps/web/lib/profile/constants/selects.ts). */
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
].join(',');
const ACCOUNT_SELECT = [
  'id',
  'org_id',
  'auth_user_id',
  'email',
  'phone_e164',
  'whatsapp_e164',
  'email_verified',
  'email_verified_at',
  'phone_verified',
  'phone_verified_at',
  'whatsapp_verified',
  'whatsapp_verified_at',
  'preferred_contact_channels',
  'status',
  'primary_role',
  'role_status',
  'onboarding_completed_at',
  'active_profile_id',
  'created_at',
  'updated_at',
  'archived_at',
].join(',');
const PRESENCE_SELECT =
  'profile_id, state_text, state_emoji, state_expires_at, live_status, display_status, last_seen_at, presence_loaded';
const CHILD_FIELDS =
  'birth_year, school_name, school_year, confidence_level, interests, strengths, learning_preferences, motivation_styles, communication_styles';
const EDUCATOR_SELECT =
  'headline, education, experience_years, certifications, joined_date, age_groups_comfortable_with, identity_verification_status, average_rating, total_reviews, featured_video_intro_url';
const AVATAR_BUCKET = 'public-avatars';
const AVATAR_SIGNED_URL_TTL = 60 * 60;

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Base = Omit<UserProfileVM, 'kind'>;

export type SidebarUserView = {
  accountVM: UserAccountVM;
  profileVM: UserProfileVM;
  availablePersonas: ReturnType<typeof buildAvailablePersonas>;
  addablePersonas: Array<{ kind: UserProfileVM['kind']; label: string }>;
};

function check<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

function gradeOf(row: Row | null | undefined): GradeLevel | null {
  if (!row) return null;
  return (
    parseGradeLevel(row.grade_id) ?? parseGradeLevel(row.grade_label ?? row.grade_id)
  );
}

/**
 * The signed-in person's view for the web sidebar (ADR-038 phase 4b), in place of
 * the web's `buildSidebarUser` and profile builders. Every read uses the person's
 * session, as the web did, so row-level security decides what comes back.
 */
@Injectable()
export class SidebarUserService {
  constructor(private readonly notificationPreferences: NotificationPreferencesService) {}

  async sidebarUser(
    user: { id: string; email?: string | null },
    token: string,
    input: { accountId: string; profileId: string },
  ): Promise<SidebarUserView> {
    const supabase = createSupabaseSessionClient(token);
    const account = check(
      await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .eq('id', input.accountId)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as AccountRow | null;
    // An admin can read other people's accounts; the sidebar is only ever your own.
    if (!account || account.auth_user_id !== user.id) {
      throw new ForbiddenException('Not your account');
    }
    const profileRow = await this.effectiveProfile(supabase, account, input.profileId);

    const [roleRows, accountProfiles] = await Promise.all([
      supabase
        .from('user_roles')
        .select('id, org_id, role_key, assigned_by, assigned_at')
        .eq('account_id', account.id)
        .eq('org_id', account.org_id)
        .is('deleted_at', null)
        .then(check),
      supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('account_id', account.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .then(check),
    ]);
    const userRoles = mapUserRoles((roleRows ?? []) as UserRoleRow[]);
    const profileRows = (accountProfiles ?? []) as unknown as ProfileRow[];
    const accountVM = mapAccountRowToVM(account, {
      accountId: account.id,
      orgId: account.org_id,
      authEmail: user.email ?? null,
      userRoles,
    });

    const scope = { orgId: profileRow.org_id, profileId: profileRow.id };
    const [defaults, scoped, presence, avatars, privateDetails] = await Promise.all([
      this.notificationPreferences.list(token, scope),
      this.notificationPreferences.listScopes(token, scope),
      supabase
        .from('profile_presence')
        .select(PRESENCE_SELECT)
        .eq('org_id', profileRow.org_id)
        .eq('profile_id', profileRow.id)
        .is('deleted_at', null)
        .maybeSingle()
        .then(check),
      this.avatarUrls(supabase, [profileRow]),
      readPrivateDetails(supabase, [profileRow.id]),
    ]);
    const base = mapBaseProfile(this.withDetails(profileRow, privateDetails), {
      notificationDefaults: mapNotificationDefaults(defaults as never),
      notificationScopedDefaults: mapNotificationScopedDefaults(scoped),
      presence: mapProfilePresenceRowToVM(presence as never),
      avatarUrlOverride: avatars.get(profileRow.id) ?? null,
    });

    return {
      accountVM,
      profileVM: await this.profileOfKind(supabase, base, profileRow),
      availablePersonas: buildAvailablePersonas(profileRows, profileRow.id),
      addablePersonas: evaluateAddablePersonas({
        userRoles,
        primaryRole: account.primary_role ?? null,
        profileRows,
      }).addablePersonas,
    };
  }

  /** The profile shown: one of the account's own, or a child linked to it. */
  private async effectiveProfile(
    supabase: SessionClient,
    account: AccountRow,
    profileId: string,
  ): Promise<ProfileRow> {
    const profile = check(
      await supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('id', profileId)
        .eq('org_id', account.org_id)
        .is('deleted_at', null)
        .maybeSingle(),
    ) as unknown as ProfileRow | null;
    if (!profile) throw new ForbiddenException('Not your profile');
    if (profile.account_id === account.id) return profile;
    const link = check(
      await supabase
        .from('family_links')
        .select('child_account_id')
        .eq('org_id', account.org_id)
        .eq('guardian_account_id', account.id)
        .eq('child_account_id', profile.account_id)
        .is('deleted_at', null)
        .limit(1),
    ) as Row[] | null;
    if (profile.kind !== 'child' || !link?.length) {
      throw new ForbiddenException('Not your profile');
    }
    return profile;
  }

  private async profileOfKind(
    supabase: SessionClient,
    base: Base,
    row: ProfileRow,
  ): Promise<UserProfileVM> {
    if (row.kind === 'educator') return this.educator(supabase, base, row);
    if (row.kind === 'child') return this.child(supabase, base, row.id);
    if (row.kind === 'staff') return this.staff(supabase, base, row.id);
    if (row.kind === 'guardian') return this.guardian(supabase, base, row);
    return { ...base, kind: 'system' } as UserProfileVM;
  }

  private async educator(
    supabase: SessionClient,
    base: Base,
    row: ProfileRow,
  ): Promise<EducatorProfileVM> {
    const byProfile = (table: string, columns: string) =>
      supabase
        .from(table)
        .select(columns)
        .eq('profile_id', row.id)
        .is('deleted_at', null)
        .then(check) as Promise<Row[] | null>;
    const [details, subjects, grades, tags, badges, availability] = await Promise.all([
      supabase
        .from('educator_profiles')
        .select(EDUCATOR_SELECT)
        .eq('profile_id', row.id)
        .is('deleted_at', null)
        .maybeSingle()
        .then(check) as Promise<Row | null>,
      byProfile('educator_profile_subjects', 'subject'),
      byProfile('educator_profile_grade_levels', 'grade_id, grade_label'),
      byProfile('educator_profile_curriculum_tags', 'tag'),
      byProfile('educator_profile_badges', 'badge'),
      supabase
        .from('educator_availabilities')
        .select('profile_id, org_id, class_types, weekly_commitment, availability')
        .eq('profile_id', row.id)
        .is('deleted_at', null)
        .maybeSingle()
        .then(check) as Promise<Row | null>,
    ]);
    return {
      ...base,
      kind: 'educator',
      headline: details?.headline ?? null,
      subjects: subjects?.map((item) => item.subject) ?? null,
      gradesSupported: grades
        ? grades
            .map(
              (item) =>
                parseGradeLevel(item.grade_id) ?? parseGradeLevel(item.grade_label),
            )
            .filter((item): item is GradeLevel => Boolean(item))
        : null,
      education: details?.education ?? null,
      experienceYears: details?.experience_years ?? null,
      certifications: normalizeCertifications(details?.certifications),
      joinedDate: details?.joined_date ?? row.created_at,
      ageGroupsComfortableWith: details?.age_groups_comfortable_with ?? null,
      identityVerificationStatus: normalizeIdentityVerificationStatus(
        details?.identity_verification_status,
      ),
      curriculumTags: tags?.map((item) => item.tag) ?? null,
      badges: badges?.map((item) => item.badge) ?? null,
      averageRating: details?.average_rating ?? null,
      totalReviews: details?.total_reviews ?? null,
      featuredVideoIntroUrl: details?.featured_video_intro_url ?? null,
      availability: availability
        ? {
            classTypes: availability.class_types ?? null,
            weeklyCommitment: availability.weekly_commitment ?? null,
            availability: availability.availability ?? null,
          }
        : null,
    } as EducatorProfileVM;
  }

  private async child(
    supabase: SessionClient,
    base: Base,
    profileId: string,
  ): Promise<ChildProfileVM> {
    const [details, grade] = await Promise.all([
      supabase
        .from('child_profiles')
        .select(CHILD_FIELDS)
        .eq('profile_id', profileId)
        .is('deleted_at', null)
        .maybeSingle()
        .then(check) as Promise<Row | null>,
      supabase
        .from('child_profile_grade_level')
        .select('grade_id, grade_label')
        .eq('profile_id', profileId)
        .is('deleted_at', null)
        .maybeSingle()
        .then(check) as Promise<Row | null>,
    ]);
    return {
      ...base,
      kind: 'child',
      gradeLevel: gradeOf(grade),
      ...childFields(details),
    };
  }

  private async staff(
    supabase: SessionClient,
    base: Base,
    profileId: string,
  ): Promise<StaffProfileVM> {
    const [details, specialties] = await Promise.all([
      supabase
        .from('staff_profiles')
        .select(
          'department, manager_staff_id, job_title, permissions_scope, weekly_availability',
        )
        .eq('profile_id', profileId)
        .is('deleted_at', null)
        .maybeSingle()
        .then(check) as Promise<Row | null>,
      supabase
        .from('staff_profile_specialties')
        .select('specialty')
        .eq('profile_id', profileId)
        .is('deleted_at', null)
        .then(check) as Promise<Row[] | null>,
    ]);
    return {
      ...base,
      kind: 'staff',
      department: details?.department ?? null,
      managerStaffId: details?.manager_staff_id ?? null,
      jobTitle: details?.job_title ?? null,
      permissionsScope: normalizePermissionsScope(details?.permissions_scope),
      specialties: specialties?.map((item) => item.specialty) ?? null,
      weeklyAvailability: details?.weekly_availability ?? null,
    } as StaffProfileVM;
  }

  private async guardian(
    supabase: SessionClient,
    base: Base,
    row: ProfileRow,
  ): Promise<GuardianProfileVM> {
    const [details, links, invites] = await Promise.all([
      supabase
        .from('guardian_profiles')
        .select('joined_date, session_notes_visibility')
        .eq('profile_id', row.id)
        .is('deleted_at', null)
        .maybeSingle()
        .then(check) as Promise<Row | null>,
      supabase
        .from('family_links')
        .select('child_account_id')
        .eq('org_id', row.org_id)
        .eq('guardian_account_id', row.account_id)
        .is('deleted_at', null)
        .then(check) as Promise<Row[] | null>,
      supabase
        .from('family_link_invites')
        .select('*')
        .eq('org_id', row.org_id)
        .eq('created_by_account_id', row.account_id)
        .eq('status', 'pending')
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .then(check) as Promise<FamilyLinkInviteRow[] | null>,
    ]);
    const children = await this.children(
      supabase,
      row.org_id,
      (links ?? []).map((link) => link.child_account_id as string),
    );
    return {
      ...base,
      kind: 'guardian',
      children: { items: children, total: children.length },
      joinedDate: details?.joined_date ?? row.created_at,
      sessionNotesVisibility: normalizeSessionNotesVisibility(
        details?.session_notes_visibility,
      ),
      familyInvites: (invites ?? []).map(mapFamilyLinkInviteRowToVM),
    } as GuardianProfileVM;
  }

  /** A guardian's linked children, as `loadChildProfiles` built them. */
  private async children(
    supabase: SessionClient,
    orgId: string,
    childAccountIds: string[],
  ): Promise<ChildProfileVM[]> {
    if (!childAccountIds.length) return [];
    const profiles = (check(
      await supabase
        .from('profiles')
        .select(PROFILE_SELECT)
        .in('account_id', childAccountIds)
        .eq('org_id', orgId)
        .eq('kind', 'child')
        .is('deleted_at', null)
        .order('created_at'),
    ) ?? []) as unknown as ProfileRow[];
    if (!profiles.length) return [];
    const profileIds = profiles.map((profile) => profile.id);
    const [details, grades, privateDetails, accounts, avatars] = await Promise.all([
      supabase
        .from('child_profiles')
        .select(`profile_id, ${CHILD_FIELDS}`)
        .in('profile_id', profileIds)
        .is('deleted_at', null)
        .then(check) as Promise<Row[] | null>,
      supabase
        .from('child_profile_grade_level')
        .select('profile_id, grade_id, grade_label')
        .in('profile_id', profileIds)
        .is('deleted_at', null)
        .then(check) as Promise<Row[] | null>,
      readPrivateDetails(supabase, profileIds),
      // Row-level security may hide a child's account; the view then has no email.
      supabase
        .from('accounts')
        .select('id, auth_user_id, email')
        .eq('org_id', orgId)
        .in(
          'id',
          profiles.map((profile) => profile.account_id),
        )
        .is('deleted_at', null)
        .then(check) as Promise<Row[] | null>,
      this.avatarUrls(supabase, profiles),
    ]);
    const detailsById = new Map((details ?? []).map((item) => [item.profile_id, item]));
    const gradeById = new Map((grades ?? []).map((item) => [item.profile_id, item]));
    const accountById = new Map((accounts ?? []).map((item) => [item.id, item]));
    return profiles.map((profile) => {
      const account = accountById.get(profile.account_id);
      return {
        ...mapBaseProfile(this.withDetails(profile, privateDetails), {
          notificationDefaults: null,
          notificationScopedDefaults: null,
          presence: null,
          avatarUrlOverride: avatars.get(profile.id) ?? null,
        }),
        kind: 'child',
        accountAuthUserId: account?.auth_user_id ?? null,
        gradeLevel: gradeOf(gradeById.get(profile.id)),
        ...childFields(detailsById.get(profile.id)),
        accountEmail: account?.email ?? null,
      } as ChildProfileVM;
    });
  }

  private withDetails(
    row: ProfileRow,
    details: Map<string, { city: string | null; postal_code: string | null }>,
  ): ProfileRow {
    return {
      ...row,
      city: details.get(row.id)?.city ?? null,
      postal_code: details.get(row.id)?.postal_code ?? null,
    } as ProfileRow;
  }

  /** Uploaded photos signed in one request; the public URL when signing fails, as the web did. */
  private async avatarUrls(
    supabase: SessionClient,
    rows: Array<Pick<ProfileRow, 'id' | 'avatar_source' | 'avatar_url'>>,
  ): Promise<Map<string, string | null>> {
    const urls = new Map<string, string | null>();
    const toSign: Array<{ id: string; path: string }> = [];
    for (const row of rows) {
      const target = avatarTarget({
        avatar_source: row.avatar_source,
        avatar_url: row.avatar_url ?? null,
      });
      if (target.kind === 'url') urls.set(row.id, target.url);
      else toSign.push({ id: row.id, path: target.path });
    }
    if (!toSign.length) return urls;
    const bucket = supabase.storage.from(AVATAR_BUCKET);
    const { data } = await bucket.createSignedUrls(
      toSign.map((item) => item.path),
      AVATAR_SIGNED_URL_TTL,
    );
    const signed = new Map(
      (data ?? [])
        .filter((item) => item.signedUrl && item.path)
        .map((item) => [item.path as string, item.signedUrl]),
    );
    for (const { id, path } of toSign) {
      urls.set(id, signed.get(path) ?? bucket.getPublicUrl(path).data?.publicUrl ?? null);
    }
    return urls;
  }
}

function childFields(row: Row | null | undefined) {
  return {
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
