import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import type {
  ChildProfileSaveInput,
  EducatorProfileSaveInput,
  StaffProfileSaveInput,
} from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;

export type ProfileBasicsInput = {
  orgId: string;
  displayName: string | null;
  firstName: string;
  lastName: string;
  bio?: string | null;
};
export type ProfilePreferencesInput = {
  orgId: string;
  timezone?: string;
  locale?: string | null;
  languagesSpoken?: string[] | null;
  themeKey?: string | null;
};
export type ProfileAvatarInput = { orgId: string; path: string | null };
export type OnboardingStudentInput = {
  orgId: string;
  birthYear: number | null;
  gradeLevel: string | null;
};
export type OnboardingTeachingInput = {
  orgId: string;
  subjects: string[];
  gradeLevels: string[];
};
export type EducatorAvailabilityInput = {
  orgId: string;
  classTypes: string[];
  weeklyCommitment: number | null;
  availability: Record<string, Array<{ start: string; end: string }>>;
};
export type AccountContactsInput = {
  orgId: string;
  phoneE164?: string | null;
  whatsappE164?: string | null;
  preferredContactChannels?: string[] | null;
};

const CONTACT_CHANNELS = ['email', 'sms', 'whatsapp'];

function check(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.code === '42501') {
    throw new ForbiddenException('You do not have permission to change this profile.');
  }
  throw new InternalServerErrorException(
    error.message ?? 'Unable to save profile changes. Please try again.',
  );
}

const normalizeList = (values?: string[] | null) => {
  const cleaned = values?.map((value) => value.trim()).filter((value) => value) ?? [];
  return Array.from(new Set(cleaned));
};

function requireOrg(input: { orgId?: string } | null | undefined) {
  if (!input?.orgId) throw new BadRequestException('orgId is required');
}

/**
 * What a person changes about their own profile, or a guardian about their
 * child's, from the web sidebar (ADR-038 phase 3b, moved from web). Every
 * write uses the caller's session, so row-level security decides, as it did.
 */
@Injectable()
export class ProfileSelfServiceService {
  async saveBasics(token: string, profileId: string, input: ProfileBasicsInput) {
    requireOrg(input);
    const { error } = await createSupabaseSessionClient(token)
      .from('profiles')
      .update({
        display_name: input.displayName,
        first_name: input.firstName,
        last_name: input.lastName,
        bio: input.bio ?? null,
      })
      .eq('id', profileId)
      .eq('org_id', input.orgId);
    check(error);
    return { success: true };
  }

  async savePreferences(
    token: string,
    profileId: string,
    input: ProfilePreferencesInput,
  ) {
    requireOrg(input);
    const updates: Record<string, unknown> = {};
    if (input.timezone !== undefined) updates.timezone = input.timezone;
    if (input.locale !== undefined) updates.locale = input.locale;
    if (input.languagesSpoken !== undefined)
      updates.languages_spoken = input.languagesSpoken;
    if (input.themeKey !== undefined) updates.ui_theme_key = input.themeKey;
    if (!Object.keys(updates).length) throw new BadRequestException('Nothing to update');
    const { error } = await createSupabaseSessionClient(token)
      .from('profiles')
      .update(updates)
      .eq('id', profileId)
      .eq('org_id', input.orgId);
    check(error);
    return { success: true };
  }

  /** An uploaded photo's storage path, which must sit in the profile's own folder; null goes back to the seed. */
  async setAvatar(token: string, profileId: string, input: ProfileAvatarInput) {
    requireOrg(input);
    // The web builds avatar paths as <org>/avatars/<profile>/<file>.
    const folder = `${input.orgId}/avatars/${profileId}/`;
    if (
      input.path !== null &&
      (typeof input.path !== 'string' ||
        !input.path.startsWith(folder) ||
        input.path.length === folder.length ||
        input.path.slice(folder.length).includes('/') ||
        input.path.includes('..'))
    ) {
      throw new BadRequestException('Invalid profile photo.');
    }
    const updatedAt = new Date().toISOString();
    const { error } = await createSupabaseSessionClient(token)
      .from('profiles')
      .update(
        input.path
          ? {
              avatar_source: 'upload',
              avatar_url: input.path,
              avatar_updated_at: updatedAt,
            }
          : { avatar_source: 'seed', avatar_url: null, avatar_updated_at: updatedAt },
      )
      .eq('id', profileId)
      .eq('org_id', input.orgId);
    check(error);
    return { updatedAt };
  }

  async saveStaffDetails(token: string, profileId: string, input: StaffProfileSaveInput) {
    requireOrg(input);
    const supabase = createSupabaseSessionClient(token);
    const specialties = normalizeList(input.specialties);
    const { error } = await supabase.from('staff_profiles').upsert(
      {
        profile_id: profileId,
        org_id: input.orgId,
        department: input.department ?? null,
        job_title: input.jobTitle ?? null,
        weekly_availability: input.weeklyAvailability ?? null,
      },
      { onConflict: 'profile_id' },
    );
    check(error);
    await this.replaceList(supabase, 'staff_profile_specialties', 'specialty', {
      orgId: input.orgId,
      profileId,
      values: specialties,
    });
    return { success: true, specialties };
  }

  async saveChildDetails(token: string, profileId: string, input: ChildProfileSaveInput) {
    requireOrg(input);
    const gradeId = input.gradeId ?? input.gradeLabel;
    if (!gradeId) throw new BadRequestException('Grade level is required.');
    const supabase = createSupabaseSessionClient(token);
    const { error } = await supabase.from('child_profiles').upsert(
      {
        profile_id: profileId,
        org_id: input.orgId,
        birth_year: input.birthYear ?? null,
        school_name: input.schoolName ?? null,
        school_year: input.schoolYear ?? null,
        confidence_level: input.confidenceLevel ?? null,
        interests: input.interests ?? [],
        strengths: input.strengths ?? [],
        learning_preferences: input.learningPreferences ?? [],
        motivation_styles: input.motivationStyles ?? [],
        communication_styles: input.communicationStyles ?? [],
      },
      { onConflict: 'profile_id' },
    );
    check(error);
    const { error: gradeError } = await supabase.from('child_profile_grade_level').upsert(
      {
        profile_id: profileId,
        org_id: input.orgId,
        grade_id: gradeId,
        grade_label: input.gradeLabel ?? gradeId,
      },
      { onConflict: 'org_id,profile_id' },
    );
    check(gradeError);
    return { success: true };
  }

  async saveEducatorDetails(
    token: string,
    profileId: string,
    input: EducatorProfileSaveInput,
  ) {
    requireOrg(input);
    const supabase = createSupabaseSessionClient(token);
    const certifications = normalizeList(input.certifications);
    const ageGroups = normalizeList(input.ageGroups);
    const grades = Array.from(
      new Map(
        (input.gradeLevels ?? [])
          .map((grade) => {
            const gradeId = grade.gradeId?.trim() ?? '';
            return gradeId
              ? { gradeId, gradeLabel: grade.gradeLabel?.trim() ?? gradeId }
              : null;
          })
          .filter((grade): grade is NonNullable<typeof grade> => Boolean(grade))
          .map((grade) => [grade.gradeId, grade] as const),
      ).values(),
    );

    const { error } = await supabase.from('educator_profiles').upsert(
      {
        profile_id: profileId,
        org_id: input.orgId,
        headline: input.headline ?? null,
        education: input.education ?? null,
        experience_years: input.experienceYears ?? null,
        certifications: certifications.length
          ? certifications.map((name) => ({ name }))
          : null,
        age_groups_comfortable_with: ageGroups.length ? ageGroups : null,
        featured_video_intro_url: input.featuredVideoIntroUrl ?? null,
      },
      { onConflict: 'profile_id' },
    );
    check(error);

    const scope = { orgId: input.orgId, profileId };
    await this.replaceList(supabase, 'educator_profile_subjects', 'subject', {
      ...scope,
      values: normalizeList(input.subjects),
    });
    await this.replaceRows(
      supabase,
      'educator_profile_grade_levels',
      scope,
      grades.map((grade) => ({ grade_id: grade.gradeId, grade_label: grade.gradeLabel })),
    );
    await this.replaceList(supabase, 'educator_profile_curriculum_tags', 'tag', {
      ...scope,
      values: normalizeList(input.curriculumTags),
    });
    await this.replaceList(supabase, 'educator_profile_badges', 'badge', {
      ...scope,
      values: normalizeList(input.badges),
    });
    return { success: true };
  }

  /** Contact numbers and channels. Verification is never set from here. */
  async saveContacts(token: string, accountId: string, input: AccountContactsInput) {
    requireOrg(input);
    const updates: Record<string, unknown> = {};
    if (input.phoneE164 !== undefined) updates.phone_e164 = input.phoneE164;
    if (input.whatsappE164 !== undefined) updates.whatsapp_e164 = input.whatsappE164;
    if (input.preferredContactChannels !== undefined) {
      updates.preferred_contact_channels =
        input.preferredContactChannels === null
          ? null
          : input.preferredContactChannels.filter((channel) =>
              CONTACT_CHANNELS.includes(channel),
            );
    }
    if (!Object.keys(updates).length) throw new BadRequestException('Nothing to update');
    const { error } = await createSupabaseSessionClient(token)
      .from('accounts')
      .update(updates)
      .eq('id', accountId)
      .eq('org_id', input.orgId);
    check(error);
    return { success: true };
  }

  /** Mobile onboarding: a student's birth year, and their grade when chosen. */
  async saveOnboardingStudent(
    token: string,
    profileId: string,
    input: OnboardingStudentInput,
  ) {
    requireOrg(input);
    const supabase = createSupabaseSessionClient(token);
    const { error } = await supabase.from('child_profiles').upsert(
      {
        profile_id: profileId,
        org_id: input.orgId,
        birth_year: input.birthYear ?? null,
      },
      { onConflict: 'profile_id' },
    );
    check(error);
    if (input.gradeLevel) {
      await this.replaceRows(
        supabase,
        'child_profile_grade_level',
        { orgId: input.orgId, profileId },
        [{ grade_id: input.gradeLevel }],
      );
    }
    return { success: true };
  }

  /** Mobile onboarding: the subjects and grades a tutor teaches, nothing else. */
  async saveOnboardingTeaching(
    token: string,
    profileId: string,
    input: OnboardingTeachingInput,
  ) {
    requireOrg(input);
    const supabase = createSupabaseSessionClient(token);
    const scope = { orgId: input.orgId, profileId };
    await this.replaceList(supabase, 'educator_profile_subjects', 'subject', {
      ...scope,
      values: normalizeList(input.subjects),
    });
    await this.replaceList(supabase, 'educator_profile_grade_levels', 'grade_id', {
      ...scope,
      values: normalizeList(input.gradeLevels),
    });
    return { success: true };
  }

  /** A tutor's weekly availability: one row per profile. */
  async saveEducatorAvailability(
    token: string,
    profileId: string,
    input: EducatorAvailabilityInput,
  ) {
    requireOrg(input);
    const { data, error } = await createSupabaseSessionClient(token)
      .from('educator_availabilities')
      .upsert(
        {
          profile_id: profileId,
          org_id: input.orgId,
          class_types: input.classTypes ?? [],
          weekly_commitment: input.weeklyCommitment ?? null,
          availability: input.availability ?? {},
        },
        { onConflict: 'profile_id' },
      )
      .select('class_types, weekly_commitment, availability')
      .maybeSingle<{
        class_types: string[] | null;
        weekly_commitment: number | null;
        availability: EducatorAvailabilityInput['availability'] | null;
      }>();
    check(error);
    if (!data) {
      throw new InternalServerErrorException('Unable to save your availability.');
    }
    return {
      classTypes: data.class_types ?? null,
      weeklyCommitment: data.weekly_commitment ?? null,
      availability: data.availability ?? null,
    };
  }

  /** Marks onboarding finished. The first date stands. */
  async completeOnboarding(token: string, accountId: string) {
    const { error } = await createSupabaseSessionClient(token)
      .from('accounts')
      .update({ onboarding_completed_at: new Date().toISOString() })
      .eq('id', accountId)
      .is('onboarding_completed_at', null);
    check(error);
    return { success: true };
  }

  private replaceList(
    supabase: SessionClient,
    table: string,
    column: string,
    input: { orgId: string; profileId: string; values: string[] },
  ) {
    return this.replaceRows(
      supabase,
      table,
      input,
      input.values.map((value) => ({ [column]: value })),
    );
  }

  /** Deletes the profile's rows in `table`, then inserts `rows`. */
  private async replaceRows(
    supabase: SessionClient,
    table: string,
    { orgId, profileId }: { orgId: string; profileId: string },
    rows: Array<Record<string, unknown>>,
  ) {
    const { error } = await supabase
      .from(table)
      .delete()
      .eq('org_id', orgId)
      .eq('profile_id', profileId);
    check(error);
    if (!rows.length) return;
    const { error: insertError } = await supabase
      .from(table)
      .insert(rows.map((row) => ({ org_id: orgId, profile_id: profileId, ...row })));
    check(insertError);
  }
}
