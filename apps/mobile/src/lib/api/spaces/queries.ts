import { apiGet } from '@/lib/api/http-client';
import type { SpaceChannelMetaVM } from '@iconicedu/shared-types';
import type { ChannelListItem } from '@/lib/api/types';

export async function fetchLearningSpaces(orgId: string) {
  return apiGet<Record<string, unknown>[]>('/spaces', { orgId });
}

/** The header of a classroom's primary channel; null when the caller cannot see it. */
export async function fetchSpaceChannelMetaByChannelId(
  channelId: string,
): Promise<SpaceChannelMetaVM | null> {
  if (!channelId) return null;
  return apiGet<SpaceChannelMetaVM | null>('/spaces/channel-meta', { channelId });
}

export async function fetchSupportChannel(orgId: string): Promise<{
  id: string;
  topic: string | null;
  description: string | null;
  icon_key?: string | null;
  themeKey?: string | null;
  messageUiThemeKey?: 'classic' | 'feed' | null;
  updated_at?: string | null;
} | null> {
  const data = await apiGet<{
    id: string;
    topic: string | null;
    description: string | null;
    icon_key?: string | null;
    ui_theme_key?: string | null;
    ui_defaults?: { messageUiThemeKey?: unknown } | null;
    updated_at?: string | null;
  } | null>('/spaces/support-channel', { orgId });
  if (!data) return null;
  return {
    id: data.id,
    topic: data.topic ?? null,
    description: data.description ?? null,
    icon_key: data.icon_key ?? null,
    themeKey: data.ui_theme_key ?? null,
    messageUiThemeKey:
      data.ui_defaults?.messageUiThemeKey === 'classic' ||
      data.ui_defaults?.messageUiThemeKey === 'feed'
        ? data.ui_defaults.messageUiThemeKey
        : 'feed',
    updated_at: data.updated_at ?? null,
  };
}

export async function fetchLearningSpaceChannels(
  orgId: string,
  myProfileId: string,
  myAccountId: string,
  myProfileKind?: string | null,
): Promise<ChannelListItem[]> {
  const items = await apiGet<ChannelListItem[]>('/spaces/channels', {
    orgId,
    profileId: myProfileId,
    accountId: myAccountId,
    profileKind: myProfileKind ?? undefined,
  });
  const spaceItems = items.map((item) => ({
    ...item,
    is_learning_space: item.is_learning_space ?? true,
    student_profiles: item.student_profiles ?? [],
    participant_profiles: item.participant_profiles ?? [],
  }));
  if (myProfileKind === 'child') return spaceItems;

  const supportChannel = await fetchSupportChannel(orgId);
  if (!supportChannel) return spaceItems;

  return [
    ...spaceItems,
    {
      id: supportChannel.id,
      org_id: orgId,
      topic: supportChannel.topic ?? 'Support',
      description: supportChannel.description ?? null,
      kind: 'channel',
      updated_at: supportChannel.updated_at ?? new Date(0).toISOString(),
      unread_count: 0,
      thread_unread_count: 0,
      last_message_text: null,
      last_message_at: null,
      last_message_sender: null,
      icon_key: supportChannel.icon_key ?? 'life-buoy',
      themeKey: supportChannel.themeKey ?? null,
      messageUiThemeKey: supportChannel.messageUiThemeKey ?? 'feed',
      student_name: null,
      student_profiles: [],
      participant_profiles: [],
      is_learning_space: false,
      is_support: true,
    },
  ];
}
