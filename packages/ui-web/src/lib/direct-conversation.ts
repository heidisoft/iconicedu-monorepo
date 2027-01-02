import type { ChannelVM, UserProfileVM } from '@iconicedu/shared-types';

import { getProfileDisplayName } from './display-name';

/** Everyone in a direct or group message except one person, by profile or account. */
export function getOtherParticipants(
  channel: ChannelVM,
  selfId: string | null | undefined,
): UserProfileVM[] {
  return channel.collections.participants.filter(
    ({ ids }) => ids.id !== selfId && ids.accountId !== selfId,
  );
}

/** A group is known by the people in it, so a new member changes its name. */
export function getGroupMessageTitle(
  channel: ChannelVM,
  selfId: string | null | undefined,
): string {
  return (
    getOtherParticipants(channel, selfId)
      .map(({ profile }) => getProfileDisplayName(profile, 'User'))
      .join(', ') || 'Group message'
  );
}
