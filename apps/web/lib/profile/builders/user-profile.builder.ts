import type { SupabaseClient } from '@supabase/supabase-js';

import type { UserProfileVM } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * People's profiles as the app shows them, each with its kind's details, built by
 * apps/api (`POST /profiles/views`, ADR-038 phase 4c) with the reader's session.
 */
async function fetchProfileViews(
  supabase: SupabaseClient,
  profileIds: string[],
  orgId?: string,
): Promise<UserProfileVM[]> {
  const ids = Array.from(new Set(profileIds.filter(Boolean)));
  if (!ids.length) return [];
  return createApiClient(supabase).post<UserProfileVM[]>('/profiles/views', {
    profileIds: ids,
    ...(orgId ? { orgId } : {}),
  });
}

export async function buildUserProfileById(
  supabase: SupabaseClient,
  profileId: string,
): Promise<UserProfileVM | null> {
  const [profile] = await fetchProfileViews(supabase, [profileId]);
  return profile ?? null;
}

export async function buildUserProfilesByIds(
  supabase: SupabaseClient,
  orgId: string,
  profileIds: string[],
): Promise<Map<string, UserProfileVM>> {
  const profiles = await fetchProfileViews(supabase, profileIds, orgId);
  return new Map(profiles.map((profile) => [profile.ids.id, profile]));
}
