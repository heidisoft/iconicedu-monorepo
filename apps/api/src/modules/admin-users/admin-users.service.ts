import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { isCurrencyCode } from '@iconicedu/utils';
import {
  gradeLabel,
  parseGradeLevel,
  type AdminProfileDetailsInput,
  type AdminProfileDetailsResponse,
  type AdminStaffDetailsInput,
  type AdminStudentDetailsInput,
  type AdminTutorDetailsInput,
  type AdminFamilyMemberVM,
  type AdminUserAccessResponse,
  type AdminUserEditorResponse,
  type AdminUserFamilyResponse,
  type AdminUserSettingsInput,
  type GradeLevel,
} from '@iconicedu/shared-types';
import { loadAccountRoles, loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  holdsPermissionOn,
  requireOrgPermissionOn,
} from '@iconicedu/api/lib/auth/team-access';
import type { ParsedAdminAccountUpdate } from './admin-users.dto';
import { loadAdminUserEditor } from './admin-user-editor';
import {
  readPrivateDetails,
  savePrivateDetails,
} from '@iconicedu/api/lib/profile/private-details';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';

type Audit = { orgId: string; profileId: string; actorId: string };

/** Drops keys whose value is undefined so partial updates never overwrite with null. */
function defined<T extends Record<string, unknown>>(row: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

/**
 * Lets org admins and staff edit the role-specific profile details another user
 * maintains in their own settings (student, tutor and staff sections).
 */
@Injectable()
export class AdminUsersService {
  /**
   * What the reader may do to one person (ADR-037): by role everywhere, or through a
   * team that looks after their family or them as a tutor. The web asks before it shows
   * the person's page.
   */
  async access(
    authUserId: string,
    orgId: string,
    accountId: string,
  ): Promise<AdminUserAccessResponse> {
    const access = await loadOrgAccess(authUserId, orgId);
    const { data, error } = await createSupabaseServiceClient()
      .from('accounts')
      .select('id')
      .eq('org_id', orgId)
      .eq('id', accountId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (error) throw new InternalServerErrorException('Unable to load the account');
    if (!data) return { view: false, update: false, changeRole: false };
    const target = { accountId };
    const [view, update] = await Promise.all([
      holdsPermissionOn(authUserId, access, 'users.view', target),
      holdsPermissionOn(authUserId, access, 'users.update', target),
    ]);
    return {
      view,
      update: view && update,
      changeRole: view && access.permissions.includes('users.update'),
    };
  }

  /**
   * What the admin person page edits. Asks whether the reader may view this person first
   * (their role, or a team that looks after their family or them, ADR-037) and reads nothing
   * otherwise.
   */
  async editor(
    authUserId: string,
    orgId: string,
    accountId: string,
  ): Promise<AdminUserEditorResponse> {
    const access = await this.access(authUserId, orgId, accountId);
    if (!access.view) throw new NotFoundException('Person not found');
    const loaded = await loadAdminUserEditor(
      createSupabaseServiceClient(),
      orgId,
      accountId,
    );
    if (!loaded) throw new NotFoundException('Person not found');
    return { access, ...loaded };
  }

  /** Parents/guardians and children linked to an account through active family links. */
  async getFamily(
    authUserId: string,
    orgId: string,
    accountId: string,
  ): Promise<AdminUserFamilyResponse> {
    await requireOrgPermissionOn(authUserId, orgId, 'users.view', { accountId });
    const supabase = createSupabaseServiceClient();

    const { data: links, error } = await supabase
      .from('family_links')
      .select('guardian_account_id, child_account_id, relation')
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .or(`guardian_account_id.eq.${accountId},child_account_id.eq.${accountId}`)
      .returns<
        { guardian_account_id: string; child_account_id: string; relation: string }[]
      >();
    if (error) throw new InternalServerErrorException('Unable to load family links');

    const guardianRelations = new Map<string, string>();
    const childRelations = new Map<string, string>();
    for (const link of links ?? []) {
      if (link.child_account_id === accountId && link.guardian_account_id !== accountId)
        guardianRelations.set(link.guardian_account_id, link.relation);
      if (link.guardian_account_id === accountId && link.child_account_id !== accountId)
        childRelations.set(link.child_account_id, link.relation);
    }
    const memberIds = [
      ...new Set([...guardianRelations.keys(), ...childRelations.keys()]),
    ];
    if (!memberIds.length) return { guardians: [], children: [] };

    const [profilesResult, accountsResult] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, account_id, display_name')
        .eq('org_id', orgId)
        .in('account_id', memberIds)
        .is('deleted_at', null)
        .returns<{ id: string; account_id: string; display_name: string | null }[]>(),
      supabase
        .from('accounts')
        .select('id, email')
        .eq('org_id', orgId)
        .in('id', memberIds)
        .is('deleted_at', null)
        .returns<{ id: string; email: string | null }[]>(),
    ]);
    if (profilesResult.error || accountsResult.error)
      throw new InternalServerErrorException('Unable to load family members');

    const profileByAccount = new Map(
      (profilesResult.data ?? []).map((row) => [row.account_id, row]),
    );
    const emailByAccount = new Map(
      (accountsResult.data ?? []).map((row) => [row.id, row.email]),
    );
    const toMembers = (relations: Map<string, string>): AdminFamilyMemberVM[] =>
      [...relations]
        // Accounts deleted since the link was made drop out of the list.
        .filter(([id]) => emailByAccount.has(id) || profileByAccount.has(id))
        .map(([id, relation]) => {
          const profile = profileByAccount.get(id);
          const email = emailByAccount.get(id) ?? null;
          return {
            accountId: id,
            profileId: profile?.id ?? null,
            displayName: profile?.display_name?.trim() || email || 'Unnamed user',
            email,
            relation,
          };
        })
        .sort((a, b) => a.displayName.localeCompare(b.displayName));

    return {
      guardians: toMembers(guardianRelations),
      children: toMembers(childRelations),
    };
  }

  /**
   * Sign-in email, role, names and contact details of one account. Owners and
   * admins are made in Settings → Roles & permissions, and only someone of
   * their tier may edit them. An account that cannot sign in may have no email.
   */
  async updateAccount(
    authUserId: string,
    orgId: string,
    accountId: string,
    input: ParsedAdminAccountUpdate,
  ): Promise<AdminProfileDetailsResponse> {
    const actor = await requireOrgPermissionOn(authUserId, orgId, 'users.update', {
      accountId,
    });
    const supabase = createSupabaseServiceClient();

    const { data: account, error: accountError } = await supabase
      .from('accounts')
      .select(
        'id, auth_user_id, email, phone_e164, whatsapp_e164, primary_role, role_status',
      )
      .eq('id', accountId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<{
        id: string;
        auth_user_id: string | null;
        email: string | null;
        phone_e164: string | null;
        whatsapp_e164: string | null;
        primary_role: string | null;
        role_status: string | null;
      }>();
    if (accountError)
      throw new InternalServerErrorException('Unable to load the account');
    if (!account) throw new NotFoundException('Account not found');
    // A team may edit its families' and tutors' details; a role or approval is
    // organization-wide (ADR-037 §3).
    if (
      !actor.permissions.includes('users.update') &&
      ((input.primaryRole ?? null) !== (account.primary_role ?? null) ||
        (input.roleStatus ?? 'unassigned') !== (account.role_status ?? 'unassigned'))
    ) {
      throw new ForbiddenException(
        'Changing someone’s role or approval needs Edit users from your own role.',
      );
    }

    if (!input.email && account.auth_user_id)
      throw new BadRequestException({
        message: 'Email is required: this person signs in with it.',
        field: 'email',
      });

    const targetRoles = new Set(await loadAccountRoles(supabase, orgId, account.id));
    if (
      (input.primaryRole === 'owner' || input.primaryRole === 'admin') &&
      !targetRoles.has(input.primaryRole)
    )
      throw new ForbiddenException(
        'Make someone an owner or admin in Settings → Roles & permissions.',
      );
    if (targetRoles.has('owner') || targetRoles.has('admin')) {
      const allowed =
        actor.accountId === account.id ||
        actor.roles.includes('owner') ||
        (!targetRoles.has('owner') && actor.roles.includes('admin'));
      if (!allowed)
        throw new ForbiddenException(
          targetRoles.has('owner')
            ? "Only owners can edit an owner's details."
            : "Only owners and admins can edit an admin's details.",
        );
    }

    if (input.email) {
      const { data: conflict, error: conflictError } = await supabase
        .from('accounts')
        .select('id')
        .eq('org_id', orgId)
        .ilike('email', input.email)
        .neq('id', account.id)
        .is('deleted_at', null)
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (conflictError)
        throw new InternalServerErrorException('Unable to check the email');
      if (conflict)
        throw new ConflictException({
          message: 'Another account already uses this email.',
          field: 'email',
        });
    }

    const now = new Date().toISOString();
    const { error: updateError } = await supabase
      .from('accounts')
      .update({
        email: input.email,
        primary_role: input.primaryRole,
        role_status: input.roleStatus,
        ...input.account,
        // A changed number has not been verified by the user.
        ...('phone_e164' in input.account &&
        input.account.phone_e164 !== account.phone_e164
          ? { phone_verified: false, phone_verified_at: null }
          : {}),
        ...('whatsapp_e164' in input.account &&
        input.account.whatsapp_e164 !== account.whatsapp_e164
          ? { whatsapp_verified: false, whatsapp_verified_at: null }
          : {}),
        updated_at: now,
      })
      .eq('id', account.id)
      .eq('org_id', orgId);
    if (updateError) throw new InternalServerErrorException('Unable to save the account');

    if (
      account.auth_user_id &&
      input.email &&
      account.email?.toLowerCase() !== input.email
    ) {
      const { error } = await supabase.auth.admin.updateUserById(account.auth_user_id, {
        email: input.email,
      });
      if (error)
        throw new InternalServerErrorException('Unable to change the sign-in email');
    }

    // City and postal code live apart from the profile, out of other members' sight.
    const { city, postal_code: postalCode, ...profileFields } = input.profile;
    const { error: profileError } = await supabase
      .from('profiles')
      .update(
        defined({
          display_name: input.displayName,
          first_name: input.firstName,
          last_name: input.lastName,
          bio: input.bio,
          timezone: input.timezone,
          country_name: input.countryName,
          country_code: input.countryCode,
          ...profileFields,
          updated_at: now,
        }),
      )
      .eq('account_id', account.id)
      .eq('org_id', orgId)
      .is('deleted_at', null);
    if (profileError)
      throw new InternalServerErrorException('Unable to save the profile');
    if (city !== undefined || postalCode !== undefined) {
      const { data: profiles, error } = await supabase
        .from('profiles')
        .select('id')
        .eq('account_id', account.id)
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .returns<Array<{ id: string }>>();
      if (error) throw new InternalServerErrorException('Unable to save the profile');
      const current = await readPrivateDetails(
        supabase,
        (profiles ?? []).map((row) => row.id),
      );
      for (const { id } of profiles ?? []) {
        await savePrivateDetails(supabase, {
          profileId: id,
          orgId,
          city: city === undefined ? (current.get(id)?.city ?? null) : city,
          postalCode:
            postalCode === undefined
              ? (current.get(id)?.postal_code ?? null)
              : postalCode,
        });
      }
    }

    if (input.primaryRole && input.roleStatus === 'active') {
      const { error } = await supabase.from('user_roles').upsert(
        {
          org_id: orgId,
          account_id: account.id,
          role_key: input.primaryRole,
          assigned_by: account.auth_user_id,
          assigned_at: now,
          deleted_at: null,
          deleted_by: null,
        },
        { onConflict: 'org_id,account_id,role_key' },
      );
      if (error) throw new InternalServerErrorException('Unable to save the role');
    }

    return { success: true };
  }

  /** Preferred currency (profile) and notification contact channels (account). */
  async saveUserSettings(
    authUserId: string,
    orgId: string,
    accountId: string,
    input: AdminUserSettingsInput,
  ): Promise<AdminProfileDetailsResponse> {
    await requireOrgPermissionOn(authUserId, orgId, 'users.update', { accountId });
    const supabase = createSupabaseServiceClient();

    if (input.preferredCurrency !== undefined) {
      const currency = input.preferredCurrency?.trim().toUpperCase() || null;
      if (currency !== null && !isCurrencyCode(currency))
        throw new BadRequestException(
          'preferredCurrency must be an ISO 4217 code or null.',
        );
      if (!input.profileId) throw new BadRequestException('profileId is required.');
      const { data, error } = await supabase
        .from('profiles')
        .update({ preferred_currency: currency, updated_at: new Date().toISOString() })
        .eq('id', input.profileId)
        .eq('account_id', accountId)
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .select('id');
      if (error) throw new InternalServerErrorException('Unable to save the currency');
      if (!data?.length) throw new NotFoundException('Profile unavailable');
    }

    if (input.preferredContactChannels !== undefined) {
      const { data, error } = await supabase
        .from('accounts')
        .update({
          preferred_contact_channels: input.preferredContactChannels,
          updated_at: new Date().toISOString(),
        })
        .eq('id', accountId)
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .select('id');
      if (error)
        throw new InternalServerErrorException('Unable to save notification channels');
      if (!data?.length) throw new NotFoundException('Account unavailable');
    }

    return { success: true };
  }

  async saveProfileDetails(
    authUserId: string,
    orgId: string,
    profileId: string,
    input: AdminProfileDetailsInput,
  ): Promise<AdminProfileDetailsResponse> {
    const access = await loadOrgAccess(authUserId, orgId);
    const supabase = createSupabaseServiceClient();

    const { data: profile, error } = await supabase
      .from('profiles')
      .select('id, kind, account_id')
      .eq('id', profileId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string; kind: string; account_id: string | null }>();
    if (error) throw new InternalServerErrorException('Unable to load profile');
    const mayUpdate =
      access.permissions.includes('users.update') ||
      (!!profile?.account_id &&
        (await holdsPermissionOn(authUserId, access, 'users.update', {
          accountId: profile.account_id,
        })));
    if (!mayUpdate) throw new ForbiddenException('Edit users permission required');
    if (!profile || profile.kind !== input.kind)
      throw new NotFoundException('Profile unavailable');
    const actorId = access.accountId;

    const audit: Audit = { orgId, profileId, actorId };
    if (input.kind === 'child') await this.saveStudent(supabase, audit, input);
    else if (input.kind === 'educator') await this.saveTutor(supabase, audit, input);
    else await this.saveStaff(supabase, audit, input);
    return { success: true };
  }

  private async saveStudent(
    supabase: SupabaseServiceClient,
    { orgId, profileId, actorId }: Audit,
    input: AdminStudentDetailsInput,
  ) {
    const { error } = await supabase.from('child_profiles').upsert(
      {
        profile_id: profileId,
        org_id: orgId,
        updated_by: actorId,
        ...defined({
          birth_year: input.birthYear,
          school_name: input.schoolName,
          school_year: input.schoolYear,
          interests: input.interests,
          strengths: input.strengths,
          learning_preferences: input.learningPreferences,
          motivation_styles: input.motivationStyles,
          communication_styles: input.communicationStyles,
          confidence_level: input.confidenceLevel,
        }),
      },
      { onConflict: 'profile_id' },
    );
    if (error) throw new InternalServerErrorException('Unable to save student details');

    const grade = input.gradeLevel ? parseGradeLevel(input.gradeLevel) : null;
    if (grade) {
      const saved = await supabase.from('child_profile_grade_level').upsert(
        {
          org_id: orgId,
          profile_id: profileId,
          grade_id: grade,
          grade_label: gradeLabel(grade),
          updated_by: actorId,
        },
        { onConflict: 'org_id,profile_id' },
      );
      if (saved.error)
        throw new InternalServerErrorException('Unable to save grade level');
    }
  }

  private async saveTutor(
    supabase: SupabaseServiceClient,
    audit: Audit,
    input: AdminTutorDetailsInput,
  ) {
    const { orgId, profileId, actorId } = audit;
    if (input.availability) {
      const { error } = await supabase.from('educator_availabilities').upsert(
        {
          profile_id: profileId,
          org_id: orgId,
          class_types: input.availability.classTypes,
          weekly_commitment: input.availability.weeklyCommitment,
          availability: input.availability.availability,
          updated_by: actorId,
        },
        { onConflict: 'profile_id' },
      );
      if (error)
        throw new InternalServerErrorException('Unable to save tutor availability');
    }

    const details = input.details;
    if (!details) return;

    // Keep certification metadata (issuer, dates) for names that are still listed.
    const { data: existing, error: loadError } = await supabase
      .from('educator_profiles')
      .select('certifications')
      .eq('profile_id', profileId)
      .maybeSingle<{ certifications: Array<{ name?: string } | null> | null }>();
    if (loadError) throw new InternalServerErrorException('Unable to load tutor profile');
    const previous = existing?.certifications ?? [];

    const { error } = await supabase.from('educator_profiles').upsert(
      {
        org_id: orgId,
        profile_id: profileId,
        headline: details.headline ?? null,
        education: details.education ?? null,
        experience_years: details.experienceYears ?? null,
        certifications: (details.certifications ?? []).map(
          (name) => previous.find((entry) => entry?.name === name) ?? { name },
        ),
        age_groups_comfortable_with: details.ageGroups ?? [],
        featured_video_intro_url: details.featuredVideoIntroUrl ?? null,
        updated_by: actorId,
      },
      { onConflict: 'profile_id' },
    );
    if (error) throw new InternalServerErrorException('Unable to save tutor profile');

    await Promise.all([
      this.replaceSet(
        supabase,
        audit,
        'educator_profile_subjects',
        'subject',
        details.subjects,
      ),
      this.replaceSet(
        supabase,
        audit,
        'educator_profile_grade_levels',
        'grade_id',
        details.gradeLevels.map(({ gradeId }) => gradeId),
        (gradeId) => ({ grade_label: gradeLabel(gradeId as GradeLevel) }),
      ),
      this.replaceSet(
        supabase,
        audit,
        'educator_profile_curriculum_tags',
        'tag',
        details.curriculumTags ?? [],
      ),
    ]);
  }

  private async saveStaff(
    supabase: SupabaseServiceClient,
    audit: Audit,
    input: AdminStaffDetailsInput,
  ) {
    const { orgId, profileId, actorId } = audit;
    const { error } = await supabase.from('staff_profiles').upsert(
      {
        profile_id: profileId,
        org_id: orgId,
        updated_by: actorId,
        ...defined({
          job_title: input.jobTitle,
          department: input.department,
          weekly_availability: input.weeklyAvailability,
        }),
      },
      { onConflict: 'profile_id' },
    );
    if (error) throw new InternalServerErrorException('Unable to save staff details');

    if (input.specialties) {
      await this.replaceSet(
        supabase,
        audit,
        'staff_profile_specialties',
        'specialty',
        input.specialties,
        undefined,
        { conflict: false },
      );
    }
  }

  /**
   * Makes a profile's rows in a value-per-row table match `values`: upserts what is
   * listed, then deletes what is not. Tables without a unique (org, profile, value)
   * key are written with delete-then-insert instead.
   */
  private async replaceSet(
    supabase: SupabaseServiceClient,
    { orgId, profileId, actorId }: Audit,
    table: string,
    column: string,
    values: string[],
    extra?: (value: string) => Record<string, unknown>,
    { conflict = true }: { conflict?: boolean } = {},
  ) {
    const unique = [...new Set(values)];
    const rows = unique.map((value) => ({
      org_id: orgId,
      profile_id: profileId,
      [column]: value,
      updated_by: actorId,
      ...(conflict ? { deleted_at: null } : {}),
      ...extra?.(value),
    }));
    const failure = () => new InternalServerErrorException(`Unable to update ${table}`);

    if (!conflict) {
      const removed = await supabase
        .from(table)
        .delete()
        .eq('org_id', orgId)
        .eq('profile_id', profileId);
      if (removed.error) throw failure();
      if (rows.length) {
        const inserted = await supabase.from(table).insert(rows);
        if (inserted.error) throw failure();
      }
      return;
    }

    if (rows.length) {
      const saved = await supabase
        .from(table)
        .upsert(rows, { onConflict: `org_id,profile_id,${column}` });
      if (saved.error) throw failure();
    }
    let stale = supabase
      .from(table)
      .delete()
      .eq('org_id', orgId)
      .eq('profile_id', profileId);
    if (unique.length)
      stale = stale.not(
        column,
        'in',
        `(${unique.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')})`,
      );
    const removed = await stale;
    if (removed.error) throw failure();
  }
}
