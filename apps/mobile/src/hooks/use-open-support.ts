import { useCallback } from 'react';
import { useRouter } from 'expo-router';
import { useSupportChannel } from '@/hooks/use-support-channel';

/** Opens the organization's support channel; null while there is none to open. */
export function useOpenSupport(orgId: string): (() => void) | null {
  const router = useRouter();
  const { data: channel } = useSupportChannel(orgId);
  const open = useCallback(() => {
    if (!channel?.id) return;
    router.push({
      pathname: '/(app)/channel/[channelId]',
      params: {
        channelId: channel.id,
        topic: channel.topic ?? 'Live Support',
        iconKey: channel.icon_key ?? 'life-buoy',
        themeKey: channel.themeKey ?? '',
        messageUiThemeKey: channel.messageUiThemeKey ?? 'feed',
        isLearningSpace: '0',
        purpose: 'support',
      },
    });
  }, [channel, router]);
  return channel?.id ? open : null;
}
