import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChannelDirectoryEntryVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/** Open channels this person may find and join (ADR-028 §8). */
export function getChannelDirectory(
  supabase: SupabaseClient,
  { orgId, profileId }: { orgId: string; profileId: string },
): Promise<ChannelDirectoryEntryVM[]> {
  const query = new URLSearchParams({ orgId, profileId });
  return createApiClient(supabase).get<ChannelDirectoryEntryVM[]>(
    `/channels/directory?${query.toString()}`,
  );
}
