import type { SupabaseClient } from '@supabase/supabase-js';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * Opens the direct message between two people, starting one if they may. Returns null
 * when the organization's messaging rules or their classes do not connect them.
 */
export async function ensureDirectMessage(
  supabase: SupabaseClient,
  input: { orgId: string; profileId: string; otherProfileId: string },
): Promise<{ channelId: string } | null> {
  const result = await createApiClient(supabase).post<{ channelId?: string } | null>(
    '/channels/ensure-dm',
    input,
  );
  return result?.channelId ? { channelId: result.channelId } : null;
}
