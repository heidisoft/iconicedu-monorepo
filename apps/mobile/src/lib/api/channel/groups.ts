import type {
  GroupMessageOptionsVM,
  GroupMessageResultVM,
} from '@iconicedu/shared-types';
import { apiGet, apiPost } from '@/lib/api/http-client';

type Target = { orgId: string; profileId: string; channelId: string };

/** Who can be added to this conversation, and why others can't. */
export function fetchGroupOptions({ orgId, profileId, channelId }: Target) {
  return apiGet<GroupMessageOptionsVM>('/channels/group-options', {
    orgId,
    profileId,
    channelId,
  });
}

/** Starts a new group with these people too; the conversation itself stays as it is. */
export function addPeopleToConversation(
  { orgId, profileId, channelId }: Target,
  profileIds: string[],
) {
  return apiPost<GroupMessageResultVM>(`/channels/${channelId}/add-people`, {
    orgId,
    profileId,
    profileIds,
  });
}

export function leaveGroupMessage({ orgId, profileId, channelId }: Target) {
  return apiPost<{ left: true }>(`/channels/${channelId}/leave`, { orgId, profileId });
}
