import type { OrgPermissionKey } from '@iconicedu/shared-types';
import { resolveAccountAccess } from '@iconicedu/api/lib/auth/org-access';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

export type PermissionHolder = { accountId: string; profileId: string };

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new Error(result.error.message);
  return result.data ?? [];
}

/** One profile for each active member who holds every one of these permissions. */
export async function listPermissionHolders(
  supabase: SupabaseServiceClient,
  orgId: string,
  required: readonly OrgPermissionKey[],
): Promise<PermissionHolder[]> {
  const roleRows = rowsOf(
    await supabase
      .from('user_roles')
      .select('account_id')
      .eq('org_id', orgId)
      .in('role_key', ['owner', 'admin', 'staff'])
      .is('deleted_at', null)
      .returns<Array<{ account_id: string }>>(),
  );
  const accountIds = [...new Set(roleRows.map((row) => row.account_id))];
  if (!accountIds.length) return [];
  const profiles = rowsOf(
    await supabase
      .from('profiles')
      .select(
        'id, account_id, created_at, account:accounts!profiles_account_id_fkey!inner(status, deleted_at)',
      )
      .eq('org_id', orgId)
      .in('account_id', accountIds)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .returns<
        Array<{
          id: string;
          account_id: string;
          account: { status: string; deleted_at: string | null };
        }>
      >(),
  ).filter((row) => row.account.status === 'active' && !row.account.deleted_at);
  const firstProfile = new Map<string, string>();
  for (const profile of profiles) {
    if (!firstProfile.has(profile.account_id)) {
      firstProfile.set(profile.account_id, profile.id);
    }
  }
  const holders = await Promise.all(
    [...firstProfile].map(async ([accountId, profileId]) => {
      const { permissions } = await resolveAccountAccess(supabase, orgId, {
        id: accountId,
      });
      return required.every((key) => permissions.includes(key))
        ? { accountId, profileId }
        : null;
    }),
  );
  return holders.filter((holder): holder is PermissionHolder => holder !== null);
}
