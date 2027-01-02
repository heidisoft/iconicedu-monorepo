'use server';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import {
  saveProfileOnboardingStatus,
  type SaveProfileOnboardingStatusInput,
} from '@iconicedu/web/lib/api/onboarding-status';
import type { UserOnboardingStatusVM } from '@iconicedu/shared-types';

export type OnboardingStatusUpdateInput = SaveProfileOnboardingStatusInput;

export async function upsertUserOnboardingStatusAction(
  input: OnboardingStatusUpdateInput,
): Promise<UserOnboardingStatusVM> {
  const supabase = await createSupabaseServerClient();
  return saveProfileOnboardingStatus(supabase, input);
}
