import type { ActivityFeedVM } from '@iconicedu/shared-types';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

const EMPTY_FEED: ActivityFeedVM = {
  activeTab: 'all',
  tabs: [],
  sections: [],
  nextCursor: null,
  unreadCount: 0,
};

/**
 * The profile's activity feed, built by apps/api: it reads with the caller's
 * session, so row-level security decides which items and actors they see.
 */
export async function buildActivityFeedForProfile(
  supabase: SupabaseClient,
  orgId: string,
  profileId: string,
): Promise<ActivityFeedVM> {
  if (!profileId) return EMPTY_FEED;
  return createApiClient(supabase).get<ActivityFeedVM>(
    '/activity-feed',
    { orgId, profileId },
    { cache: 'no-store' },
  );
}

export async function buildActivityFeedUnreadCountForProfile(
  supabase: SupabaseClient,
  orgId: string,
  profileId: string,
): Promise<number> {
  const feed = await buildActivityFeedForProfile(supabase, orgId, profileId);
  return feed.unreadCount ?? 0;
}
