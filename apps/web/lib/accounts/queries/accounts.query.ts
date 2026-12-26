import type { SupabaseClient } from '@supabase/supabase-js';

import type { AccountRow, MyAccountVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { getRequestWorkspaceSlug } from '@iconicedu/web/lib/org/request-workspace';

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
