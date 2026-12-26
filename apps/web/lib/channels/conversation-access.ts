import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConversationAccessVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type Target = { orgId: string; channelId: string; profileId: string | null };

/**
 * What the viewer may do in a conversation, decided by apps/api (ADR-028 §3). If it
 * can't be asked it is null, and the page is read only rather than offering what might
 * be refused.
 */
export async function getConversationAccess(
  supabase: SupabaseClient,
  { orgId, channelId, profileId }: Target,
): Promise<ConversationAccessVM | null> {
  if (!profileId) return null;
  try {
    const query = new URLSearchParams({ orgId, profileId });
    return await createApiClient(supabase).get<ConversationAccessVM>(
      `/channels/${channelId}/access?${query.toString()}`,
    );
  } catch {
    return null;
  }
}
