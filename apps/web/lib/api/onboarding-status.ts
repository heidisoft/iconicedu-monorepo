import type { OnboardingStep, UserOnboardingStatusVM } from '@iconicedu/shared-types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

export type SaveProfileOnboardingStatusInput = {
  profileId: string;
  orgId: string;
  currentStep: OnboardingStep | null;
  completed: boolean;
  lastCompletedStep?: OnboardingStep | null;
};

/** Where the profile is in onboarding; null when it has no status yet. */
export async function getProfileOnboardingStatus(
  supabase: SupabaseClient,
  profileId: string,
): Promise<UserOnboardingStatusVM | null> {
  const status = await createApiClient(supabase).get<UserOnboardingStatusVM | null>(
    '/onboarding/profile-status',
    { profileId },
    { cache: 'no-store' },
  );
  // The API sends an empty body for "no status yet".
  return status ?? null;
}

export function saveProfileOnboardingStatus(
  supabase: SupabaseClient,
  input: SaveProfileOnboardingStatusInput,
): Promise<UserOnboardingStatusVM> {
  return createApiClient(supabase).put<UserOnboardingStatusVM>(
    '/onboarding/profile-status',
    { ...input, lastCompletedStep: input.lastCompletedStep ?? null },
  );
}
