import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChannelReadStatesVM, ChannelRowsVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * The org's channels the person can see (or the one with this id or direct-message key),
 * with their members, capabilities and the account's read states, from apps/api.
 */
export function getChannelRows(
  supabase: SupabaseClient,
  orgId: string,
  input: { channelId?: string; dmKey?: string; accountId?: string | null } = {},
): Promise<ChannelRowsVM> {
  return createApiClient(supabase).get<ChannelRowsVM>(
    '/channels/rows',
    {
      orgId,
      channelId: input.channelId,
      dmKey: input.dmKey,
      accountId: input.accountId ?? undefined,
    },
    { cache: 'no-store' },
  );
}

/** These accounts' channel and thread read states, as far as the person may read them. */
export async function getChannelReadStates(
  supabase: SupabaseClient,
  orgId: string,
  accountIds: string[],
): Promise<ChannelReadStatesVM> {
  if (!accountIds.length) return { channels: [], threads: [] };
  return createApiClient(supabase).get<ChannelReadStatesVM>(
    '/channels/read-states',
    { orgId, accountIds: accountIds.join(',') },
    { cache: 'no-store' },
  );
}
