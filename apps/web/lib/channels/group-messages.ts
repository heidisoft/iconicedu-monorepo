import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  GroupMessageOptionsVM,
  GroupMessageOriginVM,
  GroupMessageResultVM,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type Target = { orgId: string; channelId: string; profileId: string };

/** The group message calls of apps/api, which decides who may be in one. */
export function createGroupMessagesClient(
  supabase: SupabaseClient,
  { orgId, channelId, profileId }: Target,
) {
  const api = createApiClient(supabase);
  const actor = { orgId, profileId };
  return {
    loadOptions: () =>
      api.get<GroupMessageOptionsVM>('/channels/group-options', { ...actor, channelId }),
    addPeople: (profileIds: string[]) =>
      api.post<GroupMessageResultVM>(`/channels/${channelId}/add-people`, {
        ...actor,
        profileIds,
      }),
    leave: () => api.post<{ left: true }>(`/channels/${channelId}/leave`, actor),
  };
}

/** Who else was in the conversation this group came from. Only context, so never fatal. */
export async function getGroupOrigin(
  supabase: SupabaseClient,
  { orgId, channelId, profileId }: Target,
): Promise<string[] | null> {
  try {
    const { startedFrom } = await createApiClient(supabase).get<GroupMessageOriginVM>(
      `/channels/${channelId}/origin`,
      { orgId, profileId },
    );
    return startedFrom;
  } catch {
    return null;
  }
}
