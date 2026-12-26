import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import type {
  OnboardingStep,
  UserOnboardingStatusRow,
  UserOnboardingStatusVM,
} from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

const ONBOARDING_STEPS: ReadonlySet<OnboardingStep> = new Set<OnboardingStep>([
  'account-phone',
  'profile',
  'preferences-timezone',
  'location',
  'family',
  'student-profile',
  'educator-profile',
  'staff-profile',
  'educator-availability',
]);

export type SaveProfileOnboardingStatusInput = {
  profileId?: unknown;
  orgId?: unknown;
  currentStep?: unknown;
  lastCompletedStep?: unknown;
  completed?: unknown;
};

function toVM(row: UserOnboardingStatusRow): UserOnboardingStatusVM {
  return {
    id: row.id,
    orgId: row.org_id,
    profileId: row.profile_id,
    currentStep: row.current_step ?? null,
    lastCompletedStep: row.last_completed_step ?? null,
    progress: row.progress ?? null,
    completed: row.completed,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requireId(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${name} is required`);
  }
  return value.trim();
}

function optionalStep(value: unknown, name: string): OnboardingStep | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !ONBOARDING_STEPS.has(value as OnboardingStep)) {
    throw new BadRequestException(`${name} is not an onboarding step`);
  }
  return value as OnboardingStep;
}

/**
 * Where one profile is in onboarding. Reads and writes with the caller's
 * session: row-level security lets the profile's owner or an org admin in.
 */
@Injectable()
export class ProfileOnboardingStatusService {
  async get(
    accessToken: string,
    profileId: string,
  ): Promise<UserOnboardingStatusVM | null> {
    const { data, error } = await createSupabaseSessionClient(accessToken)
      .from('user_onboarding_status')
      .select('*')
      .eq('profile_id', requireId(profileId, 'profileId'))
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<UserOnboardingStatusRow>();
    if (error) throw new InternalServerErrorException(error.message);
    return data ? toVM(data) : null;
  }

  async save(
    accessToken: string,
    input: SaveProfileOnboardingStatusInput,
  ): Promise<UserOnboardingStatusVM> {
    const row = {
      profile_id: requireId(input.profileId, 'profileId'),
      org_id: requireId(input.orgId, 'orgId'),
      current_step: optionalStep(input.currentStep, 'currentStep'),
      last_completed_step: optionalStep(input.lastCompletedStep, 'lastCompletedStep'),
      progress: null,
      completed: input.completed === true,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await createSupabaseSessionClient(accessToken)
      .from('user_onboarding_status')
      .upsert(row, { onConflict: 'profile_id,org_id' })
      .select('*')
      .maybeSingle<UserOnboardingStatusRow>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!data)
      throw new InternalServerErrorException('Unable to update onboarding status');
    return toVM(data);
  }
}
