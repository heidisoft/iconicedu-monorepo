jest.mock('@/lib/messages/open-live-session', () => ({
  openLiveSession: jest.fn((href: string) =>
    require('react-native').Linking.openURL(
      require('@/lib/messages/live-session-join').resolveJoinHrefForMobile(href),
    ),
  ),
  getLiveSessionShareUrl: jest.fn(async (href: string) => href),
}));
import { __test__ } from './channel-info-sheet';

describe('channel-info-sheet tab visibility', () => {
  it('shows all tabs by default', () => {
    expect(__test__.getVisibleChannelInfoTabs(null).map((tab) => tab.key)).toEqual([
      'files',
      'saved',
      'members',
    ]);
  });

  it('hides disabled tabs from channel settings', () => {
    const parsed = __test__.parseChannelUiDefaults({
      disabledTabs: ['saved', 'members', 'schedule'],
    });

    expect(__test__.getVisibleChannelInfoTabs(parsed).map((tab) => tab.key)).toEqual([
      'files',
    ]);
  });

  it('ignores info panel visibility flags for mobile tabs', () => {
    const parsed = __test__.parseChannelUiDefaults({
      infoPanel: {
        showMedia: false,
        showMembers: false,
      },
    });

    expect(__test__.getVisibleChannelInfoTabs(parsed).map((tab) => tab.key)).toEqual([
      'files',
      'saved',
      'members',
    ]);
  });

  it('deduplicates disabled tabs and ignores unsupported values', () => {
    const parsed = __test__.parseChannelUiDefaults({
      disabledTabs: ['saved', 'saved', 'bogus', 'files'],
    });

    expect(parsed.disabledTabs).toEqual(['saved', 'files']);
  });
});

describe('channel-info-sheet notification controls', () => {
  it('stays hidden while the feature flag is off', () => {
    expect(
      __test__.resolveNotificationControlsVisibility({
        enabled: false,
        channelId: 'channel-1',
        orgId: 'org-1',
        profileId: 'profile-1',
      }),
    ).toBe(false);
  });

  it('shows once the flag is on and the identity is complete', () => {
    expect(
      __test__.resolveNotificationControlsVisibility({
        enabled: true,
        channelId: 'channel-1',
        orgId: 'org-1',
        profileId: 'profile-1',
      }),
    ).toBe(true);
  });

  it('stays hidden when the channel or identity is missing', () => {
    expect(
      __test__.resolveNotificationControlsVisibility({
        enabled: true,
        channelId: '',
        orgId: 'org-1',
        profileId: 'profile-1',
      }),
    ).toBe(false);
    expect(
      __test__.resolveNotificationControlsVisibility({
        enabled: true,
        channelId: 'channel-1',
        orgId: '',
        profileId: 'profile-1',
      }),
    ).toBe(false);
    expect(
      __test__.resolveNotificationControlsVisibility({
        enabled: true,
        channelId: 'channel-1',
        orgId: 'org-1',
        profileId: '',
      }),
    ).toBe(false);
  });

  it('maps learning spaces to the learning_space scope and everything else to channel', () => {
    expect(__test__.resolveNotificationScopeKind('space')).toBe('learning_space');
    expect(__test__.resolveNotificationScopeKind('channel')).toBe('channel');
    expect(__test__.resolveNotificationScopeKind('dm')).toBe('channel');
  });
});

describe('channel-info-sheet files (ADR-038 5a)', () => {
  it('shows the files apps/api lists, pictures as images', () => {
    const items = __test__.toFileItems([
      {
        ids: { id: 'file-1', orgId: 'org-1', channelId: 'channel-1' },
        kind: 'file',
        url: 'https://signed.example/notes.pdf',
        storagePath: 'org-1/channel-1/notes.pdf',
        name: 'notes.pdf',
        mimeType: 'application/pdf',
        size: 1200,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        ids: { id: 'media-1', orgId: 'org-1', channelId: 'channel-1' },
        kind: 'file',
        url: 'https://signed.example/photo.png',
        storagePath: 'org-1/channel-1/photo.png',
        name: 'Image',
        mimeType: 'image/*',
        createdAt: '2026-12-02T00:00:00Z',
      },
    ]);
    expect(items).toEqual([
      {
        id: 'file-1',
        name: 'notes.pdf',
        url: 'https://signed.example/notes.pdf',
        storagePath: 'org-1/channel-1/notes.pdf',
        mimeType: 'application/pdf',
        size: 1200,
        createdAt: '2026-12-01T00:00:00Z',
        kind: 'file',
      },
      {
        id: 'media-1',
        name: 'Image',
        url: 'https://signed.example/photo.png',
        storagePath: 'org-1/channel-1/photo.png',
        mimeType: 'image/*',
        size: undefined,
        createdAt: '2026-12-02T00:00:00Z',
        kind: 'image',
      },
    ]);
  });
});
