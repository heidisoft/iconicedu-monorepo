import type { SupabaseClient } from '@supabase/supabase-js';

import type { ProfileRow } from '@iconicedu/shared-types';

import { PROFILE_SELECT } from '@iconicedu/web/lib/profile/constants/selects';

export async function getProfilesByAccountIds(
  supabase: SupabaseClient,
  orgId: string,
  accountIds: string[],
) {
  if (!accountIds.length) {
    return { data: [] as ProfileRow[] };
  }
  return supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('account_id', accountIds)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .returns<ProfileRow[]>();
}

export async function getProfilesByIds(
  supabase: SupabaseClient,
  orgId: string,
  profileIds: string[],
) {
  if (!profileIds.length) {
    return { data: [] as ProfileRow[] };
  }
  return supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('id', profileIds)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .returns<ProfileRow[]>();
}
