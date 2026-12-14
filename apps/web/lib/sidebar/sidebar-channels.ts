import type {
  ChannelVM,
  ISODateTime,
  SidebarLeftDataVM,
  UUID,
} from '@iconicedu/shared-types';

import { buildUnreadClearedChannel } from './learning-space-unread';

/**
 * The sidebar's Channels: every active organization channel the person can open.
 * A private channel shows to its members only, so a staff-only channel appears here
 * once its members are added. Classrooms, direct messages and class requests have
 * their own places in the sidebar. Support comes first, then the rest by name.
 */
export function listSidebarChannels(
  channels: ChannelVM[],
  accountId: string,
): ChannelVM[] {
  return channels
    .filter(
      (channel) =>
        channel.basics.kind === 'channel' &&
        channel.basics.purpose !== 'learning-space' &&
        channel.basics.purpose !== 'chass-requests' &&
        channel.lifecycle.status !== 'archived' &&
        (channel.basics.purpose === 'support' ||
          channel.basics.visibility === 'public' ||
          channel.collections.participants.some(
            (participant) => participant.ids.accountId === accountId,
          )),
    )
    .sort(
      (a, b) =>
        Number(b.basics.purpose === 'support') - Number(a.basics.purpose === 'support') ||
        (a.basics.topic ?? '').localeCompare(b.basics.topic ?? ''),
    );
}

export function markSidebarChannelRead(
  sidebarData: SidebarLeftDataVM,
  channelId?: UUID | null,
  input?: { lastReadMessageId?: UUID | null; lastReadAt?: ISODateTime | null },
): SidebarLeftDataVM {
  const channels = sidebarData.collections.channels;
  if (!channelId || !channels?.some((channel) => channel.ids.id === channelId)) {
    return sidebarData;
  }
  return {
    ...sidebarData,
    collections: {
      ...sidebarData.collections,
      channels: channels.map((channel) =>
        channel.ids.id === channelId
          ? buildUnreadClearedChannel(channel, input)
          : channel,
      ),
    },
  };
}
