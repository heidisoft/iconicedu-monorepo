import type {
  ChannelKind,
  ChannelLiveSessionConfigVM,
  ChannelUiDefaultsVM,
  MessageUiThemeKeyVM,
} from '@iconicedu/shared-types';

/** Direct and group messages look like a chat; channels look like a feed. */
export function defaultMessageUiThemeKeyForChannelKind(
  kind: ChannelKind,
): MessageUiThemeKeyVM {
  return kind === 'dm' || kind === 'group_dm' ? 'classic' : 'feed';
}

/** Display defaults for a conversation whose information panel starts closed. */
export function withInfoPanelDisabled(
  uiDefaults?: ChannelUiDefaultsVM | null,
): ChannelUiDefaultsVM {
  return {
    ...(uiDefaults ?? {}),
    defaultRightPanelOpen: false,
    defaultRightPanelKey: uiDefaults?.defaultRightPanelKey ?? 'channel_info',
    infoPanel: {
      ...(uiDefaults?.infoPanel ?? {}),
      showHeader: false,
      showDetails: false,
      showMedia: false,
      showMembers: false,
      showQuickActions: false,
      showHiddenQuickActions: false,
    },
  };
}

/** The live session settings to save: nothing when off, and a link only for `custom`. */
export function toStoredLiveSessionConfig(
  value: ChannelLiveSessionConfigVM | null | undefined,
): ChannelLiveSessionConfigVM | null {
  if (!value?.enabled) return null;
  return {
    enabled: true,
    provider: value.provider,
    mode: value.mode ?? 'video',
    joinUrl:
      value.provider === 'custom' &&
      typeof value.joinUrl === 'string' &&
      value.joinUrl.trim().length > 0
        ? value.joinUrl.trim()
        : null,
  };
}
