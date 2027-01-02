'use server';

import type { DayAvailability, EducatorAvailabilityVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export type SaveEducatorAvailabilityActionInput = {
  profileId: string;
  orgId: string;
  classTypes?: string[] | null;
  weeklyCommitment?: number | null;
  availability?: DayAvailability | null;
};

/** A tutor's weekly availability, saved by apps/api with their session (ADR-038 3e). */
export async function saveEducatorAvailabilityAction(
  input: SaveEducatorAvailabilityActionInput,
): Promise<EducatorAvailabilityVM> {
  const supabase = await createSupabaseServerClient();
  return createApiClient(supabase).put<EducatorAvailabilityVM>(
    `/profiles/${input.profileId}/educator-availability`,
    {
      orgId: input.orgId,
      classTypes: input.classTypes ?? null,
      weeklyCommitment: input.weeklyCommitment ?? null,
      availability: input.availability ?? null,
    },
  );
}
