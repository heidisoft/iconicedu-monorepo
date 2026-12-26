import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  LearningSpaceByChannelVM,
  LearningSpaceRelationsVM,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/** The classrooms the person can see, with their channel links and participants. */
export function getLearningSpaceRelations(
  supabase: SupabaseClient,
  orgId: string,
): Promise<LearningSpaceRelationsVM> {
  return createApiClient(supabase).get<LearningSpaceRelationsVM>(
    '/spaces/relations',
    { orgId },
    { cache: 'no-store' },
  );
}

/** The classroom a channel belongs to, or null when the person can see none. */
export async function getLearningSpaceByChannel(
  supabase: SupabaseClient,
  orgId: string,
  channelId: string,
): Promise<LearningSpaceByChannelVM | null> {
  const found = await createApiClient(supabase).get<LearningSpaceByChannelVM | null>(
    `/spaces/by-channel/${encodeURIComponent(channelId)}`,
    { orgId },
    { cache: 'no-store' },
  );
  return found ?? null;
}
