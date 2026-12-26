import type { SupabaseClient } from '@supabase/supabase-js';

import type { UserRoleRow } from '@iconicedu/shared-types';

import { getMyAccounts } from '@iconicedu/web/lib/accounts/queries/accounts.query';

/**
 * The roles of one of the signed-in person's own accounts, from apps/api
 * (`GET /accounts/mine`, ADR-038 phase 4d). Anyone else's account has none here.
 */
export async function getUserRoles(
  supabase: SupabaseClient,
  accountId: string,
  orgId: string,
): Promise<{ data: UserRoleRow[] | null; error: { message: string } | null }> {
  const { data, error } = await getMyAccounts(supabase);
  if (error) return { data: null, error };
  const mine = data?.find(
    (item) => item.account.id === accountId && item.account.org_id === orgId,
  );
  return { data: mine?.roles ?? [], error: null };
}
