/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

const mockUseLocalSearchParams = jest.fn();
const mockUseRouter = jest.fn(() => ({ back: jest.fn() }));
const mockUseIsFocused = jest.fn(() => true);
const mockFetchIsChannelMember = jest.fn();
const mockConversationHeader = jest.fn(() => null);
const mockUseQuery = jest.fn();
const mockRefetch = jest.fn();
const mockSendTextMessage = jest.fn();
const mockAddOptimisticMessage = jest.fn();
const mockDropOptimisticMessage = jest.fn();
const mockFlags: Record<string, boolean> = {};
const latestInputProps: { current: any } = { current: null };
const latestListProps: { current: any } = { current: null };
const latestActionsSheetProps: { current: any } = { current: null };
const mockChannelMembers = [
  { id: 'prof-1', name: 'Staff User', role: 'staff' },
  { id: 'tutor-1', name: 'Taylor Tutor', role: 'educator' },
  { id: 'parent-1', name: 'Pat Parent', role: 'guardian' },
];
const mockQueryClient = {
  setQueryData: jest.fn(),
  invalidateQueries: jest.fn(),
  refetchQueries: jest.fn(),
};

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
    addOptimisticMessage: mockAddOptimisticMessage,
    dropOptimisticMessage: mockDropOptimisticMessage,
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
    spaceChannelMeta: (channelId: string) => ['spaceChannelMeta', channelId],
    channelReadState: (channelId: string, accountId: string) => [
      'channelReadState',
      channelId,
      accountId,
    ],
    channelMembership: (orgId: string, channelId: string, profileId: string) => [
      'channelMembership',
      orgId,
      channelId,
      profileId,
    ],
  },
  fetchSpaceChannelMetaByChannelId: jest.fn(async () => null),
  fetchChannelReadState: jest.fn(async () => ({
    lastReadMessageId: null,
    unreadCount: 0,
  })),
  fetchIsChannelMember: (...args: unknown[]) => mockFetchIsChannelMember(...args),
  markChannelReadState: jest.fn(),
  sendTextMessage: (...args: unknown[]) => mockSendTextMessage(...args),
  fetchChannelMembers: jest.fn(async () => []),
  sendFileMessage: jest.fn(),
  sendFilesMessage: jest.fn(),
  uploadChannelFile: jest.fn(),
  buildMessageStoragePath: jest.fn(),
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
  MessageInput: (props: unknown) => {
    latestInputProps.current = props;
    const { Text } = require('react-native');
    return <Text>MessageInput</Text>;
  },
}));

jest.mock('@/components/messages/themes/registry', () => ({
  resolveMobileMessageUiTheme: () => ({
    key: 'classic',
    MessageList: (props: unknown) => {
      latestListProps.current = props;
      return null;
    },
  }),
}));

jest.mock('@/components/messages/message-actions-sheet', () => ({
  MessageActionsSheet: (props: unknown) => {
    latestActionsSheetProps.current = props;
    return null;
  },
}));

jest.mock('@/hooks/use-push-nudge', () => ({
  usePushNudge: () => ({
    isVisible: false,
    nudgeVariant: null,
    triggerNudge: jest.fn(async () => undefined),
    handleEnable: jest.fn(),
    handleOpenSettings: jest.fn(),
    handleDismiss: jest.fn(),
  }),
}));

jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: (key: string) => mockFlags[key] ?? false,
}));

jest.mock('@/components/messages/typing-indicator', () => ({
  TypingIndicator: () => null,
}));

jest.mock('@/components/messages/conversation-header', () => ({
  ConversationHeader: (props: unknown) => mockConversationHeader(props),
}));

const mockClassroomHeroHeader = jest.fn((_props: unknown) => null);
jest.mock('@/components/messages/classroom-hero-header', () => ({
  ClassroomHeroHeader: (props: unknown) => mockClassroomHeroHeader(props),
}));

jest.mock('@/components/messages/channel-info-sheet', () => ({
  ChannelInfoSheet: () => null,
}));

jest.mock('@/components/lessons/classroom-sessions-tab', () => ({
  ClassroomSessionsTab: () => null,
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

import SpaceDetailScreen from './[channelId]';

function renderScreen() {
  return render(<SpaceDetailScreen />);
}

describe('SpaceDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseQuery.mockImplementation(
      ({ queryKey }: { queryKey: [string, ...string[]] }) => {
        switch (queryKey[0]) {
          case 'spaceChannelMeta':
            return { data: null, isLoading: false };
          case 'channelReadState':
            return {
              data: {
                lastReadMessageId: null,
                unreadCount: 0,
              },
            };
          case 'channelMembership':
            return { data: mockFetchIsChannelMember(), isLoading: false };
          case 'channelMembers':
            return { data: mockChannelMembers, isLoading: false };
          default:
            return { data: undefined, isLoading: false };
        }
      },
    );
  });

  it('renders the composer for staff observers who are not classroom members', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
      topic: 'Biology',
    });
    mockFetchIsChannelMember.mockReturnValue(false);

    renderScreen();

    await waitFor(() => {
      expect(screen.getByText('MessageInput')).toBeTruthy();
    });
    expect(screen.queryByText('Read-only supervised conversation')).toBeNull();
    expect(mockConversationHeader).toHaveBeenCalledWith(
      expect.objectContaining({ isReadOnly: false }),
    );
  });

  it('renders the composer for staff members who belong to the classroom', async () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
      topic: 'Biology',
    });
    mockFetchIsChannelMember.mockReturnValue(true);

    renderScreen();

    await waitFor(() => {
      expect(screen.getByText('MessageInput')).toBeTruthy();
    });
    expect(screen.queryByText('Read-only supervised conversation')).toBeNull();
    expect(mockConversationHeader).toHaveBeenCalledWith(
      expect.objectContaining({ isReadOnly: false }),
    );
  });

  it('keeps the compact header while the classroom hero flag is off', () => {
    for (const key of Object.keys(mockFlags)) delete mockFlags[key];
    renderScreen();
    expect(mockConversationHeader).toHaveBeenCalled();
    expect(mockClassroomHeroHeader).not.toHaveBeenCalled();
  });

  it('renders the classroom hero header behind its flag', () => {
    mockFlags['enable-mobile-classroom-hero-header'] = true;
    renderScreen();
    expect(mockClassroomHeroHeader).toHaveBeenCalledWith(
      expect.objectContaining({ collapsed: false, onBack: expect.any(Function) }),
    );
    expect(mockConversationHeader).not.toHaveBeenCalled();
    // The tab bar rides inside the overlay header; the list scrolls beneath it
    // and drives scroll-to-hide.
    expect(mockClassroomHeroHeader.mock.calls[0][0]).toHaveProperty('children');
    // One shared controller drives the header and the list on the UI thread.
    const controller = mockClassroomHeroHeader.mock.calls[0][0].controller;
    expect(controller).toEqual(
      expect.objectContaining({ requestExpand: expect.any(Function) }),
    );
    expect(latestListProps.current.collapsibleHeader).toBe(controller);
    expect(latestListProps.current.contentInsetTop).toBe(0);
    delete mockFlags['enable-mobile-classroom-hero-header'];
  });

  it('passes no collapsible header to the list while the hero flag is off', () => {
    for (const key of Object.keys(mockFlags)) delete mockFlags[key];
    renderScreen();
    expect(latestListProps.current.collapsibleHeader).toBeUndefined();
  });

  it('refetches messages when the screen is focused', () => {
    mockUseLocalSearchParams.mockReturnValue({
      channelId: 'channel-1',
      topic: 'Biology',
    });
    mockFetchIsChannelMember.mockReturnValue(true);
    mockUseIsFocused.mockReturnValue(true);

    renderScreen();

    expect(mockRefetch).toHaveBeenCalled();
  });

  describe('private messages (parity with the channel screen and web)', () => {
    const privateMessage = {
      ids: { id: 'private-1', orgId: 'org-1' },
      core: {
        type: 'text',
        sender: {
          ids: { id: 'tutor-1', orgId: 'org-1' },
          profile: { displayName: 'Taylor' },
        },
        createdAt: '2026-01-01T00:00:00Z',
        visibility: { type: 'specific-users', userIds: ['tutor-1', 'parent-1'] },
      },
      social: { reactions: [] },
      content: { text: 'Private' },
    };

    beforeEach(() => {
      mockUseLocalSearchParams.mockReturnValue({
        channelId: 'channel-1',
        topic: 'Biology',
      });
      mockFetchIsChannelMember.mockReturnValue(true);
      for (const key of Object.keys(mockFlags)) delete mockFlags[key];
      latestInputProps.current = null;
      latestListProps.current = null;
      latestActionsSheetProps.current = null;
    });

    it('offers the audience picker and mentions when the flags are on', () => {
      mockFlags['enable-channel-communications'] = true;
      mockFlags['enable-mobile-message-composer-parity'] = true;
      renderScreen();
      expect(latestInputProps.current.audienceParticipants).toEqual(mockChannelMembers);
      expect(latestInputProps.current.enableMentions).toBe(true);
      expect(latestInputProps.current.mentionCandidates.map((c: any) => c.id)).toEqual([
        'tutor-1',
        'parent-1',
      ]);
      expect(latestListProps.current.audienceParticipants).toEqual(mockChannelMembers);
    });

    it('hides the audience picker while channel communications is off', () => {
      renderScreen();
      expect(latestInputProps.current.audienceParticipants).toBeUndefined();
    });

    it('shows a sent message instantly under the id it is sent with', async () => {
      mockFlags['enable-mobile-instant-send'] = true;
      mockSendTextMessage.mockResolvedValue({ id: 'm1' });
      renderScreen();
      await act(() => latestInputProps.current.onSend('Hello class'));

      expect(mockAddOptimisticMessage).toHaveBeenCalledTimes(1);
      const optimistic = mockAddOptimisticMessage.mock.calls[0][0];
      expect(optimistic.content.text).toBe('Hello class');
      expect(optimistic.core.sender.ids.id).toBe('prof-1');
      const options = mockSendTextMessage.mock.calls[0][6];
      expect(options.clientMessageId).toBe(optimistic.ids.id);
      expect(mockDropOptimisticMessage).not.toHaveBeenCalled();
    });

    it('removes the instant copy when the send fails', async () => {
      mockFlags['enable-mobile-instant-send'] = true;
      mockSendTextMessage.mockRejectedValue(new Error('offline'));
      jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      renderScreen();
      await act(() => latestInputProps.current.onSend('Hello class'));

      const optimistic = mockAddOptimisticMessage.mock.calls[0][0];
      expect(mockDropOptimisticMessage).toHaveBeenCalledWith(optimistic.ids.id);
      expect(Alert.alert).toHaveBeenCalledWith('Failed to send', 'offline');
    });

    it('sends the chosen audience and mentions', async () => {
      mockFlags['enable-channel-communications'] = true;
      mockSendTextMessage.mockResolvedValue({ id: 'm1' });
      renderScreen();
      const mentions = [{ profileId: 'parent-1', displayName: 'Pat', start: 0, end: 4 }];
      await act(() =>
        latestInputProps.current.onSend('@Pat hi', {
          audienceProfileIds: ['parent-1'],
          mentions,
        }),
      );
      expect(mockSendTextMessage).toHaveBeenCalledWith(
        'channel-1',
        'prof-1',
        'org-1',
        '@Pat hi',
        undefined,
        undefined,
        { mentions, audienceProfileIds: ['parent-1'] },
      );
    });

    it('explains a refused send', async () => {
      const { ApiError } = jest.requireActual('@/lib/api/http-client');
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      mockSendTextMessage.mockRejectedValue(
        new ApiError('Students can only send messages to everyone in the channel', 403),
      );
      renderScreen();
      await act(() =>
        latestInputProps.current.onSend('hi', { audienceProfileIds: ['tutor-1'] }),
      );
      expect(alert).toHaveBeenCalledWith(
        'Message not sent',
        'Students can only send messages to everyone in the channel',
      );
      alert.mockRestore();
    });

    it('keeps private messages read-only for staff outside the audience', () => {
      renderScreen();
      act(() => latestListProps.current.onThreadOpen(privateMessage));
      expect(latestInputProps.current.replyTo ?? null).toBeNull();

      act(() => latestListProps.current.onMessageLongPress(privateMessage));
      expect(latestActionsSheetProps.current.isReadOnly).toBe(true);
      act(() => latestActionsSheetProps.current.onQuoteReply?.(privateMessage));
      expect(latestInputProps.current.quoteReplyTo ?? null).toBeNull();
    });

    it('still lets audience members reply in the thread', () => {
      renderScreen();
      const ownAudienceMessage = {
        ...privateMessage,
        core: {
          ...privateMessage.core,
          visibility: { type: 'specific-users', userIds: ['tutor-1', 'prof-1'] },
        },
      };
      act(() => latestListProps.current.onThreadOpen(ownAudienceMessage));
      expect(latestInputProps.current.replyTo).toBe(ownAudienceMessage);
    });
  });
});
