import type {
  AdminChannelDetail,
  AdminChannelMember,
  ChannelLiveSessionConfigVM,
  UserProfileVM,
} from '@iconicedu/shared-types';

import { requireAdminAuthContext } from '@iconicedu/web/lib/admin/_auth-context';
import { getAdminLiveSessionConfig } from '@iconicedu/web/lib/admin/live-session-config';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

export type ChannelDetail = Omit<AdminChannelDetail, 'liveSession' | 'members'> & {
  liveSession: ChannelLiveSessionConfigVM;
  participants: UserProfileVM[];
  /** Who among all members, shown or not, may post where only staff and managers can. */
  managerIds: string[];
  /** Members whose account isn't active any more: kept as they are when saving. */
  unlistedMembers: AdminChannelMember[];
};

/**
 * One channel for the admin editor. `knownProfiles` is everyone who can be added, which
 * the page loads anyway, so members are matched to it instead of looked up again.
 */
export async function getChannelDetail(
  channelId: string,
  knownProfiles: readonly UserProfileVM[],
): Promise<ChannelDetail> {
  const { supabase, orgId } = await requireAdminAuthContext();
  const { members, liveSession, ...detail } = await createApiClient(
    supabase,
  ).get<AdminChannelDetail>(
    `/admin/channels/${encodeURIComponent(orgId)}/${encodeURIComponent(channelId)}`,
  );
  const knownById = new Map(knownProfiles.map((profile) => [profile.ids.id, profile]));
  return {
    ...detail,
    liveSession: getAdminLiveSessionConfig(liveSession),
    participants: members.flatMap(({ profileId }) => knownById.get(profileId) ?? []),
    managerIds: members
      .filter((member) => member.roleInChannel === 'manager')
      .map((member) => member.profileId),
    unlistedMembers: members.filter(({ profileId }) => !knownById.has(profileId)),
  };
}
