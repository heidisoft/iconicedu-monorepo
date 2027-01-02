import type { ChannelVM } from '@iconicedu/shared-types';

/** The organization's open support channel, if it has one. */
export function findSupportChannelId(channels: readonly ChannelVM[]): string | null {
  return (
    channels.find(
      (channel) =>
        channel.basics.kind === 'channel' &&
        channel.basics.purpose === 'support' &&
        channel.lifecycle.status !== 'archived',
    )?.ids.id ?? null
  );
}
