import type { SupabaseClient } from '@supabase/supabase-js';

import type { AccountRow, AccountStatus, MyAccountVM } from '@iconicedu/shared-types';

import { ACCOUNT_SELECT } from '@iconicedu/web/lib/accounts/constants/selects';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { getRequestWorkspaceSlug } from '@iconicedu/web/lib/org/request-workspace';

type AccountInsertPayload = {
  orgId: string;
  authUserId: string;
  email: string | null;
};

export async function getAccountsByOrgId(
  supabase: SupabaseClient,
  orgId: string,
  options?: { status?: AccountStatus },
) {
  const query = supabase
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('org_id', orgId)
    .is('deleted_at', null);

  if (options?.status) {
    query.eq('status', options.status);
  }

  return query.returns<AccountRow[]>();
}

type Lookup<T> = { data: T; error: { message: string } | null };

/**
 * The signed-in person's accounts from apps/api (`GET /accounts/mine`, ADR-038 phase
 * 4d), oldest first, each with its workspace and roles. With no session there are none.
 */
export async function getMyAccounts(
  supabase: SupabaseClient,
): Promise<Lookup<MyAccountVM[] | null>> {
  try {
    const accounts = await createApiClient(supabase).get<MyAccountVM[]>('/accounts/mine');
    return { data: accounts ?? [], error: null };
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authenticated') {
      return { data: [], error: null };
    }
    return {
      data: null,
      error: {
        message: error instanceof Error ? error.message : 'Unable to load accounts',
      },
    };
  }
}

/**
 * The person's account for a request that names no workspace: the one for the workspace
 * whose page made the request, otherwise their first. Prefer
 * `getAccountByAuthUserIdInOrg` where the workspace is known. Always the signed-in
 * person's own: `_authUserId` is kept for the callers' sake.
 */
export async function getAccountByAuthUserId(
  supabase: SupabaseClient,
  _authUserId: string,
): Promise<Lookup<AccountRow | null>> {
  const { data: mine, error } = await getMyAccounts(supabase);
  if (error) return { data: null, error };
  const [first = null, ...others] = mine ?? [];
  if (!others.length) return { data: first?.account ?? null, error: null };

  const slug = await getRequestWorkspaceSlug();
  const match = slug ? mine?.find((item) => item.org?.slug === slug) : null;
  return { data: (match ?? first)?.account ?? null, error: null };
}

export async function getAccountsByAuthUserId(
  supabase: SupabaseClient,
  _authUserId: string,
): Promise<Lookup<AccountRow[] | null>> {
  const { data, error } = await getMyAccounts(supabase);
  return { data: data ? data.map((item) => item.account) : null, error };
}

export async function getAccountByAuthUserIdInOrg(
  supabase: SupabaseClient,
  _authUserId: string,
  orgId: string,
): Promise<Lookup<AccountRow | null>> {
  const { data, error } = await getMyAccounts(supabase);
  if (error) return { data: null, error };
  return {
    data: data?.find((item) => item.account.org_id === orgId)?.account ?? null,
    error,
  };
}

export async function insertAccountForAuthUser(
  supabase: SupabaseClient,
  payload: AccountInsertPayload,
) {
  return supabase
    .from('accounts')
    .insert({
      org_id: payload.orgId,
      auth_user_id: payload.authUserId,
      email: payload.email,
      preferred_contact_channels: ['email'],
      status: 'active',
    })
    .select(ACCOUNT_SELECT)
    .single<AccountRow>();
}

export async function getAccountsByIds(
  supabase: SupabaseClient,
  orgId: string,
  accountIds: string[],
) {
  if (!accountIds.length) {
    return { data: [] as AccountRow[] };
  }
  return supabase
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('org_id', orgId)
    .in('id', accountIds)
    .is('deleted_at', null)
    .returns<AccountRow[]>();
}

export async function getAccountByEmail(
  supabase: SupabaseClient,
  orgId: string,
  email: string,
) {
  return supabase
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('org_id', orgId)
    .ilike('email', email)
    .is('deleted_at', null)
    .maybeSingle<AccountRow>();
}

export async function updateAccountAuthUserId(
  supabase: SupabaseClient,
  accountId: string,
  authUserId: string,
) {
  return supabase
    .from('accounts')
    .update({
      auth_user_id: authUserId,
      status: 'active',
      updated_by: authUserId,
    })
    .eq('id', accountId)
    .select(ACCOUNT_SELECT)
    .single<AccountRow>();
}

export async function updateAccountStatus(
  supabase: SupabaseClient,
  accountId: string,
  orgId: string,
  status: AccountStatus,
  updatedBy?: string | null,
) {
  return supabase
    .from('accounts')
    .update({
      status,
      updated_by: updatedBy ?? null,
    })
    .eq('id', accountId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .select(ACCOUNT_SELECT)
    .maybeSingle<AccountRow>();
}

export async function updateAccountActiveProfile(
  supabase: SupabaseClient,
  input: {
    accountId: string;
    orgId: string;
    activeProfileId: string | null;
    updatedBy?: string | null;
  },
) {
  return supabase
    .from('accounts')
    .update({
      active_profile_id: input.activeProfileId,
      updated_by: input.updatedBy ?? null,
    })
    .eq('id', input.accountId)
    .eq('org_id', input.orgId)
    .is('deleted_at', null)
    .select(ACCOUNT_SELECT)
    .maybeSingle<AccountRow>();
}
