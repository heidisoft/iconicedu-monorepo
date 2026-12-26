import type { UserProfileVM } from '@iconicedu/shared-types';

import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

/**
 * The people an admin may add to a classroom or a channel: every profile of an active
 * account in the workspace, a child with their guardians' names. apps/api reads them
 * after checking the person may pick people (ADR-038 phase 4f); someone who may not is
 * offered nobody.
 */
export async function getActiveParticipantProfiles(
  orgId: string,
): Promise<UserProfileVM[]> {
  if (!orgId) {
    return [];
  }
  const supabase = await createSupabaseServerClient();
  try {
    return (
      (await createApiClient(supabase).get<UserProfileVM[]>(
        `/admin/users/${encodeURIComponent(orgId)}/participants`,
        {},
        { cache: 'no-store' },
      )) ?? []
    );
  } catch (error) {
    if (error instanceof ApiHttpError && error.status === 403) {
      return [];
    }
    throw error;
  }
}
