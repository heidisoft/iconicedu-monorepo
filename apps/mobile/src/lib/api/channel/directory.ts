import type { ChannelDirectoryEntryVM } from '@iconicedu/shared-types';
import { apiGet, apiPost } from '@/lib/api/http-client';

/** Open channels this person may find and join (ADR-028 §8). */
export function fetchChannelDirectory(orgId: string, profileId: string) {
  return apiGet<ChannelDirectoryEntryVM[]>('/channels/directory', { orgId, profileId });
}

/** Leaves an open channel; the API refuses channels everyone in the audience is in. */
export function leaveChannel(orgId: string, channelId: string, profileId: string) {
  return apiPost<{ left: true }>(`/channels/${channelId}/leave`, { orgId, profileId });
}
