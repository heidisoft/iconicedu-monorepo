import { Alert } from 'react-native';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockUseLocalSearchParams = jest.fn();
const mockRouterPush = jest.fn();
const mockUseRouter = jest.fn(() => ({ back: jest.fn(), push: mockRouterPush }));
const mockEnsureDirectMessageChannelForProfiles = jest.fn();
const mockUseIsFocused = jest.fn(() => true);
const mockFetchIsChannelMember = jest.fn();
const mockConversationHeader = jest.fn(() => null);
const mockClassroomHeroHeader = jest.fn(() => null);
const mockUseMobileFeatureFlag = jest.fn(() => false);
const mockUseQuery = jest.fn();
const mockRefetch = jest.fn();
const mockQueryClient = {
  setQueryData: jest.fn(),
  invalidateQueries: jest.fn(),
  refetchQueries: jest.fn(),
};

const mockSendTextMessage = jest.fn();
const mockSendFileMessage = jest.fn();
const mockCan = jest.fn(() => false);
const latestListProps: {
  current: {
    pendingUploads: Array<{ id: string }>;
    onRetryUpload: (id: string) => Promise<void>;
  } | null;
} = { current: null };
const latestInputProps: { current: { onSend: (text: string) => Promise<void> } | null } =
  { current: null };

jest.mock('@/hooks/use-channels', () => ({ useChannels: () => ({ data: [] }) }));
jest.mock('@/hooks/use-push-nudge', () => ({
  usePushNudge: () => ({ isVisible: false, triggerNudge: jest.fn() }),
}));
jest.mock('@/components/messages/themes/feed-message-list', () => ({
  FeedMessageList: (props: NonNullable<typeof latestListProps.current>) => {
    latestListProps.current = props;
    return null;
  },
}));
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => ({ can: mockCan, isReady: true }),
}));
jest.mock('expo-router', () => ({
  useLocalSearchParams: (...args: unknown[]) => mockUseLocalSearchParams(...args),
  useRouter: (...args: unknown[]) => mockUseRouter(...args),
}));

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: (...args: unknown[]) => mockUseIsFocused(...args),
}));

jest.mock('@tanstack/react-query', () => ({
  useQuery: (...args: unknown[]) => mockUseQuery(...args),
  useQueryClient: () => mockQueryClient,
}));

jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({
    data: {
      org_id: 'org-1',
      id: 'acct-1',
    },
  }),
}));

jest.mock('@/hooks/use-profile', () => ({
  useProfile: () => ({
    data: {
      id: 'prof-1',
      kind: 'staff',
      display_name: 'Staff User',
      first_name: 'Staff',
    },
  }),
}));

jest.mock('@/hooks/use-join-live-session', () => ({
  useJoinLiveSession: () => ({
    mutateAsync: jest.fn().mockRejectedValue(new Error('not configured in test')),
  }),
}));

jest.mock('@/hooks/use-messages', () => ({
  useMessages: () => ({
    data: [],
    isLoading: false,
    isRefetching: false,
    refetch: mockRefetch,
    loadMore: jest.fn(),
    toggleReaction: jest.fn(),
    typingUsers: [],
    broadcastTyping: jest.fn(),
    broadcastTypingStop: jest.fn(),
    addOptimisticMessage: jest.fn(),
    dropOptimisticMessage: jest.fn(),
    sendingMessageIds: new Set<string>(),
  }),
}));

jest.mock('@/hooks/use-space-sessions', () => ({
  useSpaceSessions: () => ({
    schedules: [],
    isLoading: false,
    error: null,
  }),
}));

jest.mock('@/lib/api/queries', () => ({
  queryKeys: {
    channelReadState: (channelId: string, accountId: string) => [
      'channelReadState',
      channelId,
      accountId,
    ],
    channelMeta: (channelId: string, orgId: string, accountId: string) => [
      'channelMeta',
      channelId,
      orgId,
      accountId,
    ],
    directMessages: (orgId: string, profileId: string) => [
      'directMessages',
      orgId,
      profileId,
    ],
    channelMembership: (orgId: string, channelId: string, profileId: string) => [
      'channelMembership',
      orgId,
      channelId,
      profileId,
    ],
  },
  fetchChannelMetaByChannelId: jest.fn(async () => null),
  fetchChannelReadState: jest.fn(async () => ({
    lastReadMessageId: null,
    unreadCount: 0,
  })),
  fetchIsChannelMember: (...args: unknown[]) => mockFetchIsChannelMember(...args),
  ensureDirectMessageChannelForProfiles: (...args: unknown[]) =>
    mockEnsureDirectMessageChannelForProfiles(...args),
  markChannelReadState: jest.fn(),
  sendTextMessage: (...args: unknown[]) => mockSendTextMessage(...args),
  sendFileMessage: (...args: unknown[]) => mockSendFileMessage(...args),
  sendFilesMessage: jest.fn(),
  uploadChannelFile: jest.fn(),
  buildMessageStoragePath: jest.fn(),
  deleteMessage: jest.fn(),
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    colors: {
      pageBg: '#ffffff',
      teal: '#2dd4a8',
      tealBg: '#f0fdfa',
      bg: '#ffffff',
      text: '#0f172a',
      textMuted: '#94a3b8',
      textFaint: '#cbd5e1',
      border: '#e2e8f0',
      inputBg: '#f8fafc',
      card: '#ffffff',
    },
  }),
}));

jest.mock('@/components/messages/message-list', () => ({
  findLatestUnreadIncomingMessageId: () => null,
  MessageList: () => null,
}));

jest.mock('@/components/messages/message-input', () => ({
  MessageInput: (props: { onSend: (text: string) => Promise<void> }) => {
    const { Text } = require('react-native');
    latestInputProps.current = props;
    return <Text>MessageInput</Text>;
  },
}));

jest.mock('@/components/messages/typing-indicator', () => ({
  TypingIndicator: () => null,
}));

jest.mock('@/components/messages/conversation-header', () => ({
  ConversationHeader: (props: unknown) => mockConversationHeader(props),
}));

jest.mock('@/components/messages/classroom-hero-header', () => ({
  ClassroomHeroHeader: (props: unknown) => mockClassroomHeroHeader(props),
}));

jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: (...args: unknown[]) => mockUseMobileFeatureFlag(...args),
}));

jest.mock('@/hooks/use-collapsible-header', () => ({
  ...jest.requireActual('@/hooks/use-collapsible-header'),
  useCollapsibleHeader: () => ({
    progress: { value: 1 },
    range: { value: 0 },
    locked: { value: false },
    expand: jest.fn(),
    animateTo: jest.fn(),
    requestExpand: jest.fn(),
  }),
}));

jest.mock('@/components/messages/message-actions-sheet', () => ({
  MessageActionsSheet: () => null,
}));

jest.mock('@/components/messages/channel-info-sheet', () => ({
  ChannelInfoSheet: ({
    onProfilePress,
  }: {
    onProfilePress: (user: { ids: { id: string } }) => void;
  }) => {
    const { Text } = require('react-native');
    return (
      <Text onPress={() => onProfilePress({ ids: { id: 'prof-2' } })}>open-profile</Text>
    );
  },
}));

jest.mock('@/components/messages/profile-sheet', () => ({
  ProfileSheet: ({
    visible,
    onMessagePress,
  }: {
    visible: boolean;
    onMessagePress?: () => void;
  }) => {
    const { Text } = require('react-native');
    return visible && onMessagePress ? (
      <Text onPress={onMessagePress}>message-user</Text>
    ) : null;
  },
}));

jest.mock('@/components/messages/space-sessions-tab', () => ({
  SpaceSessionsTab: () => null,
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

import ChannelConversationScreen from './[channelId]';

function renderScreen() {
  return render(<ChannelConversationScreen />);
}

describe('ChannelConversationScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseMobileFeatureFlag.mockReturnValue(false);
    mockUseQuery.mockImplementation(
      ({ queryKey }: { queryKey: [string, ...string[]] }) => {
        switch (queryKey[0]) {
          case 'channelMeta':
            return {
              data: {
                id: 'channel-1',
                topic: 'Biology',
                description: 'General questions',
                kind: 'channel',
                icon_key: 'book-open',
                themeKey: 'teal',
                messageUiThemeKey: 'feed',
                is_learning_space: false,
                is_support: false,
                student_profiles: [],
                participant_profiles: [],
              },
              isLoading: false,
            };
          case 'channelReadState':
            return {
              data: {
                lastReadMessageId: null,
                unreadCount: 0,
              },
            };
          case 'channelMembership':
            return { data: mockFetchIsChannelMember(), isLoading: false };
          default:
            return { data: undefined, isLoading: false };
        }
      },
    );
  });

  it('keeps the composer until the API has said what they may do', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
      topic: 'Biology',
      isLearningSpace: '0',
    });
    mockFetchIsChannelMember.mockReturnValue(false);

    renderScreen();

    await waitFor(() => {
      expect(screen.getByText('MessageInput')).toBeTruthy();
    });
    expect(screen.queryByTestId('conversation-closed-note')).toBeNull();
    expect(mockConversationHeader).toHaveBeenCalledWith(
      expect.objectContaining({ isReadOnly: false }),
    );
  });

  it('keeps support channels writable for staff even when they are not members', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
      topic: 'Support',
      purpose: 'support',
      isLearningSpace: '0',
    });
    mockFetchIsChannelMember.mockReturnValue(false);
    mockUseQuery.mockImplementation(
      ({ queryKey }: { queryKey: [string, ...string[]] }) => {
        switch (queryKey[0]) {
          case 'channelMeta':
            return {
              data: {
                id: 'channel-1',
                topic: 'Support',
                description: 'Help desk',
                kind: 'channel',
                icon_key: 'life-buoy',
                themeKey: null,
                messageUiThemeKey: 'feed',
                is_learning_space: false,
                is_support: true,
                student_profiles: [],
                participant_profiles: [],
              },
              isLoading: false,
            };
          case 'channelReadState':
            return {
              data: {
                lastReadMessageId: null,
                unreadCount: 0,
              },
            };
          case 'channelMembership':
            return { data: mockFetchIsChannelMember(), isLoading: false };
          default:
            return { data: undefined, isLoading: false };
        }
      },
    );

    renderScreen();

    await waitFor(() => {
      expect(screen.getByText('MessageInput')).toBeTruthy();
    });
    expect(screen.queryByTestId('conversation-closed-note')).toBeNull();
    expect(mockConversationHeader).toHaveBeenCalledWith(
      expect.objectContaining({ isReadOnly: false }),
    );
  });

  it('uses the classroom hero header for Support when the hero flag is enabled', () => {
    mockUseMobileFeatureFlag.mockImplementation(
      (key) => key === 'enable-mobile-classroom-hero-header',
    );
    mockUseQuery.mockImplementation(
      ({ queryKey }: { queryKey: [string, ...string[]] }) => ({
        data:
          queryKey[0] === 'channelMeta'
            ? {
                id: 'channel-1',
                topic: 'Support',
                description: 'Help desk',
                kind: 'channel',
                icon_key: 'life-buoy',
                themeKey: null,
                messageUiThemeKey: 'feed',
                is_learning_space: false,
                is_support: true,
                student_profiles: [],
                participant_profiles: [],
              }
            : undefined,
        isLoading: false,
      }),
    );

    renderScreen();

    expect(mockClassroomHeroHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Support',
        isSupportChannel: true,
        supportIsLive: false,
      }),
    );
    expect(mockConversationHeader).not.toHaveBeenCalled();
  });

  it('opens a direct message from a member profile preview', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
      topic: 'Biology',
      isLearningSpace: '0',
    });
    mockFetchIsChannelMember.mockReturnValue(true);
    mockEnsureDirectMessageChannelForProfiles.mockResolvedValue({
      channelId: 'dm-1',
      topic: 'Parent One',
    });

    renderScreen();

    fireEvent.press(screen.getByText('open-profile'));
    fireEvent.press(screen.getByText('message-user'));

    await waitFor(() => {
      expect(mockEnsureDirectMessageChannelForProfiles).toHaveBeenCalledWith(
        'org-1',
        'prof-1',
        'prof-2',
      );
    });
    await waitFor(() => {
      expect(mockRouterPush).toHaveBeenCalledWith(
        expect.objectContaining({
          pathname: '/(app)/dm/[channelId]',
          params: expect.objectContaining({ channelId: 'dm-1', topic: 'Parent One' }),
        }),
      );
    });
  });

  it('refetches messages when the screen is focused', () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
      topic: 'Biology',
      isLearningSpace: '0',
    });
    mockFetchIsChannelMember.mockReturnValue(true);
    mockUseIsFocused.mockReturnValue(true);

    renderScreen();

    expect(mockRefetch).toHaveBeenCalled();
  });

  it('hydrates channel header from metadata when opened without route params', () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
    });
    mockFetchIsChannelMember.mockReturnValue(true);

    renderScreen();

    expect(mockConversationHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Biology',
        subtitle: 'General questions',
        iconKey: 'book-open',
        themeKey: 'teal',
        loading: false,
      }),
    );
  });

  it.each([true, false])(
    'clears a post a moderator has, and says so (reliable sending: %s)',
    async (reliable) => {
      const { ApiError } = jest.requireActual('@/lib/api/http-client');
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      mockUseMobileFeatureFlag.mockImplementation(
        (key: string) => reliable && key === 'enable-message-send-reliability',
      );
      mockUseLocalSearchParams.mockReturnValue({ channelId: 'channel-1' });
      mockFetchIsChannelMember.mockReturnValue(true);
      mockSendTextMessage.mockRejectedValue(
        new ApiError('A moderator will look at it.', 403, { reason: 'held' }),
      );
      renderScreen();
      await waitFor(() => expect(screen.getByText('MessageInput')).toBeTruthy());
      // Resolving is what clears the composer.
      await act(() => latestInputProps.current!.onSend('Hello'));
      expect(alert).toHaveBeenCalledWith(
        'Waiting for a moderator',
        'A moderator will look at it.',
      );
      alert.mockRestore();
    },
  );

  describe('asking support in confidence', () => {
    const flags = ['enable-support-queue', 'enable-message-send-reliability'];
    const file = { uri: 'file://a', name: 'a.pdf', mimeType: 'application/pdf' };
    const input = () =>
      latestInputProps.current as unknown as {
        onSend: (text: string, meta: object) => Promise<void>;
        onSendAttachment: (
          files: object[],
          caption?: string,
          id?: string,
        ) => Promise<void>;
      };
    const choice = () => screen.getByLabelText('Ask in confidence');
    const confidentialOf = (call: unknown[]) =>
      (call[6] as { confidential?: boolean })?.confidential;

    beforeEach(() => {
      mockCan.mockReturnValue(false);
      mockUseLocalSearchParams.mockReturnValue({ channelId: 'channel-1' });
      mockUseMobileFeatureFlag.mockImplementation((key) => flags.includes(key));
      const original = mockUseQuery.getMockImplementation()!;
      mockUseQuery.mockImplementation((options) => {
        const result = original(options);
        return options.queryKey[0] === 'channelMeta'
          ? { ...result, data: { ...result.data, topic: 'Support', is_support: true } }
          : result;
      });
    });

    it('marks the question, then clears the choice', async () => {
      mockSendTextMessage.mockResolvedValue({ id: 'm1' });
      renderScreen();
      fireEvent(choice(), 'valueChange', true);
      await act(() => input().onSend('A worry', { clientMessageId: 'c1' }));
      expect(confidentialOf(mockSendTextMessage.mock.calls[0])).toBe(true);
      expect(choice().props.value).toBe(false);
    });

    it('keeps it when a failed question or file is sent again', async () => {
      mockSendTextMessage.mockRejectedValue(new Error('network down'));
      mockSendFileMessage.mockRejectedValue(new Error('network down'));
      renderScreen();
      fireEvent(choice(), 'valueChange', true);
      await act(() =>
        input()
          .onSend('A worry', { clientMessageId: 'c1' })
          .catch(() => {}),
      );
      await act(() => input().onSendAttachment([file], undefined, 'c2'));
      fireEvent(choice(), 'valueChange', false);
      for (const { id } of latestListProps.current!.pendingUploads) {
        await act(() => latestListProps.current!.onRetryUpload(id));
      }
      expect(mockSendTextMessage.mock.calls.map(confidentialOf)).toEqual([true, true]);
      expect(mockSendFileMessage.mock.calls.map((call) => call[9])).toEqual([true, true]);
    });

    it('is not offered to staff who answer support, or while the flag is off', () => {
      mockCan.mockReturnValue(true);
      renderScreen();
      expect(screen.queryByLabelText('Ask in confidence')).toBeNull();
      screen.unmount();
      mockCan.mockReturnValue(false);
      mockUseMobileFeatureFlag.mockReturnValue(false);
      renderScreen();
      expect(screen.queryByLabelText('Ask in confidence')).toBeNull();
    });
  });
});
