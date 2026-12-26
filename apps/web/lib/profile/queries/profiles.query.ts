import type { SupabaseClient } from '@supabase/supabase-js';

import type { AccountRow, ProfileRow } from '@iconicedu/shared-types';

import { PROFILE_SELECT } from '@iconicedu/web/lib/profile/constants/selects';

export async function getProfileByAccountId(supabase: SupabaseClient, accountId: string) {
  const accountResponse = await supabase
    .from('accounts')
    .select('id, org_id, active_profile_id')
    .eq('id', accountId)
    .is('deleted_at', null)
    .maybeSingle<Pick<AccountRow, 'id' | 'org_id' | 'active_profile_id'>>();

  const account = accountResponse.data ?? null;
  if (account?.active_profile_id) {
    const activeProfileResponse = await supabase
      .from('profiles')
      .select(PROFILE_SELECT)
      .eq('id', account.active_profile_id)
      .eq('account_id', accountId)
      .eq('org_id', account.org_id)
      .is('deleted_at', null)
      .maybeSingle<ProfileRow>();

    if (activeProfileResponse.data) {
      return activeProfileResponse;
    }
  }

  const fallbackQuery = supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('account_id', accountId)
    .is('deleted_at', null);

  if (account?.org_id) {
    fallbackQuery.eq('org_id', account.org_id);
  }

  return fallbackQuery
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<ProfileRow>();
}

export async function getProfileById(supabase: SupabaseClient, profileId: string) {
  return supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('id', profileId)
    .is('deleted_at', null)
    .maybeSingle<ProfileRow>();
}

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

export async function getProfilesByKind(
  supabase: SupabaseClient,
  orgId: string,
  kind: string,
) {
  return supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('org_id', orgId)
    .eq('kind', kind)
    .is('deleted_at', null)
    .returns<ProfileRow[]>();
}
