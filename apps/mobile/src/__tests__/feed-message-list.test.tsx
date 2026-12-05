import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { ActivityIndicator, FlatList, StyleSheet } from 'react-native';
import type {
  AudioRecordingMessageVM,
  FileAttachmentVM,
  ImageAttachmentVM,
  MessageVM,
  ReactionVM,
  ThreadVM,
} from '@iconicedu/shared-types';
import {
  buildFeedMessageGroups,
  FeedMessageList,
} from '@/components/messages/themes/feed-message-list';
import { resolveMobileMessageUiTheme } from '@/components/messages/themes/registry';
import { lightColors as mockLightColors } from '@/lib/theme';

const mockFetchThreadMessages = jest.fn();
const mockUseOnlineProfileIds = jest.fn(() => new Map());
const mockMarkThreadRead = jest.fn();
const mockReportMobileObservedError = jest.fn();

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: mockLightColors }),
}));

jest.mock('@/lib/api/queries', () => ({
  fetchThreadMessages: (...args: unknown[]) => mockFetchThreadMessages(...args),
}));

jest.mock('@/hooks/use-online-profile-ids', () => ({
  useOnlineProfileIds: (...args: unknown[]) => mockUseOnlineProfileIds(...args),
}));

jest.mock('@/hooks/use-mark-read', () => ({
  useMarkRead: () => ({ markThreadRead: mockMarkThreadRead }),
}));

jest.mock('@/lib/analytics/report-error', () => ({
  reportMobileObservedError: (...args: unknown[]) =>
    mockReportMobileObservedError(...args),
}));

jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    storage: {
      from: () => ({
        createSignedUrl: jest.fn(async (path: string) => ({
          data: { signedUrl: `https://signed.example/${path}` },
          error: null,
        })),
      }),
    },
  },
}));

function makeSender(
  id: string,
  name: string,
  kind = 'educator',
  presence?: MessageVM['core']['sender']['presence'],
) {
  return {
    kind,
    ids: { id, orgId: 'org-1', accountId: `acc-${id}` },
    profile: {
      displayName: name,
      avatar: {
        source: 'seed' as const,
        seed: id,
        url: null,
        updatedAt: '2025-01-01T00:00:00Z',
      },
    },
    presence,
    prefs: {},
    meta: { createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' },
  } as unknown as MessageVM['core']['sender'];
}

function makeTextMessage(
  id: string,
  text: string,
  input?: {
    senderId?: string;
    senderName?: string;
    thread?: ThreadVM;
    reactions?: ReactionVM[];
    presence?: MessageVM['core']['sender']['presence'];
    createdAt?: string;
  },
): MessageVM {
  return {
    ids: { id, orgId: 'org-1' },
    core: {
      type: 'text',
      sender: makeSender(
        input?.senderId ?? 'profile-1',
        input?.senderName ?? 'Mark T',
        'educator',
        input?.presence,
      ),
      createdAt: input?.createdAt ?? '2025-01-15T10:30:00Z',
      visibility: { type: 'all' },
    },
    social: { reactions: input?.reactions ?? [], thread: input?.thread },
    state: {},
    content: { text },
  } as unknown as MessageVM;
}

function makeImageMessage(count: number): MessageVM {
  const attachments: ImageAttachmentVM[] = Array.from({ length: count }, (_, index) => ({
    type: 'image',
    url: `https://example.com/image-${index}.jpg`,
    name: `image-${index}.jpg`,
    width: 600,
    height: 600,
  }));

  return {
    ids: { id: `image-${count}`, orgId: 'org-1' },
    core: {
      type: 'image',
      sender: makeSender('profile-1', 'Mark T'),
      createdAt: '2025-01-15T10:30:00Z',
      visibility: { type: 'all' },
    },
    social: { reactions: [] },
    state: {},
    content: { text: 'Photo update' },
    attachment: attachments[0],
    attachments,
  } as unknown as MessageVM;
}

function makeFileMessage(text = 'Please review this file.'): MessageVM {
  const attachment: FileAttachmentVM = {
    type: 'file',
    url: 'https://example.com/worksheet.pdf',
    name: 'worksheet.pdf',
    mimeType: 'application/pdf',
    size: 123_000,
  };

  return {
    ids: { id: 'file-1', orgId: 'org-1' },
    core: {
      type: 'file',
      sender: makeSender('profile-1', 'Mark T'),
      createdAt: '2025-01-15T10:30:00Z',
      visibility: { type: 'all' },
    },
    social: { reactions: [] },
    state: {},
    content: { text },
    attachment,
  } as unknown as MessageVM;
}

function makeAudioMessage(text = 'Audio note for context.'): MessageVM {
  return {
    ids: { id: 'audio-1', orgId: 'org-1' },
    core: {
      type: 'audio-recording',
      sender: makeSender('profile-1', 'Mark T'),
      createdAt: '2025-01-15T10:30:00Z',
      visibility: { type: 'all' },
    },
    social: { reactions: [] },
    state: {},
    content: { text },
    audio: {
      url: 'https://example.com/audio.m4a',
      durationSeconds: 12,
      mimeType: 'audio/mp4',
      waveform: [0.2, 0.5, 0.8],
    },
  } as unknown as AudioRecordingMessageVM;
}

describe('FeedMessageList', () => {
  beforeEach(() => {
    mockFetchThreadMessages.mockReset();
    // Threads open by default, so any threaded message loads its replies.
    mockFetchThreadMessages.mockResolvedValue([]);
    mockUseOnlineProfileIds.mockReset();
    mockUseOnlineProfileIds.mockReturnValue(new Map());
  });

  it('is selected by the mobile feed registry', () => {
    const theme = resolveMobileMessageUiTheme('feed');
    expect(theme.key).toBe('feed');
    expect(theme.MessageList).not.toBe(
      resolveMobileMessageUiTheme('classic').MessageList,
    );
  });

  describe('staff review of private messages', () => {
    const privateMessage = (): MessageVM => {
      const message = makeTextMessage('private-1', 'He was unwell this week', {
        senderId: 'tutor-1',
        senderName: 'Taylor Tutor',
      });
      return {
        ...message,
        core: {
          ...message.core,
          visibility: { type: 'specific-users', userIds: ['tutor-1', 'parent-1'] },
        },
      } as MessageVM;
    };
    const reactionButtonState = () =>
      screen.getByLabelText('Add emoji reaction').props.accessibilityState;

    it('disables reactions for a viewer outside the audience', () => {
      render(
        <FeedMessageList
          messages={[privateMessage()]}
          currentProfileId="staff-1"
          onReactionToggle={jest.fn()}
        />,
      );
      expect(screen.getByText('He was unwell this week')).toBeTruthy();
      expect(reactionButtonState()).toEqual(expect.objectContaining({ disabled: true }));
    });

    it.each(['parent-1', 'tutor-1'])('keeps reactions for audience member %s', (id) => {
      render(
        <FeedMessageList
          messages={[privateMessage()]}
          currentProfileId={id}
          onReactionToggle={jest.fn()}
        />,
      );
      expect(reactionButtonState()).toEqual(expect.objectContaining({ disabled: false }));
    });
  });

  it('renders feed posts instead of classic bubbles', () => {
    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Happy Friday!')]}
        currentProfileId="profile-current"
      />,
    );

    expect(screen.getByTestId('feed-message-list')).toBeTruthy();
    expect(screen.getByTestId('feed-message-post')).toBeTruthy();
    expect(screen.getByText('Happy Friday!')).toBeTruthy();
    expect(screen.getByText('Tutor')).toBeTruthy();
  });

  it('groups same-sender feed messages within the visual time window into one post', () => {
    const messages = [
      makeTextMessage('msg-1', 'First update.', {
        createdAt: '2025-01-15T10:30:00Z',
      }),
      makeTextMessage('msg-2', 'Second update.', {
        createdAt: '2025-01-15T10:33:00Z',
      }),
      makeTextMessage('msg-3', 'Third update.', {
        createdAt: '2025-01-15T10:35:00Z',
      }),
    ];

    expect(buildFeedMessageGroups(messages)).toHaveLength(1);

    render(<FeedMessageList messages={messages} currentProfileId="profile-current" />);

    expect(screen.getAllByTestId('feed-message-post')).toHaveLength(1);
    expect(screen.getByText('First update.')).toBeTruthy();
    expect(screen.getByText('Second update.')).toBeTruthy();
    expect(screen.getByText('Third update.')).toBeTruthy();
    expect(screen.getAllByLabelText('Add emoji reaction')).toHaveLength(1);
    expect(screen.getAllByLabelText('Reply to thread')).toHaveLength(1);
  });

  it('keeps feed messages in separate posts when sender or time window changes', () => {
    const messages = [
      makeTextMessage('msg-1', 'First update.', {
        senderId: 'profile-1',
        createdAt: '2025-01-15T10:30:00Z',
      }),
      makeTextMessage('msg-2', 'Different sender.', {
        senderId: 'profile-2',
        senderName: 'Taras H',
        createdAt: '2025-01-15T10:31:00Z',
      }),
      makeTextMessage('msg-3', 'Later follow up.', {
        senderId: 'profile-2',
        senderName: 'Taras H',
        createdAt: '2025-01-15T10:38:00Z',
      }),
    ];

    expect(buildFeedMessageGroups(messages)).toHaveLength(3);

    render(<FeedMessageList messages={messages} currentProfileId="profile-current" />);

    expect(screen.getAllByTestId('feed-message-post')).toHaveLength(3);
  });

  it('matches the classic DM empty-state text scale', () => {
    render(
      <FeedMessageList
        messages={[]}
        currentProfileId="profile-current"
        emptyTitle="No messages yet"
        emptyDescription="Looks like you have not started a conversation yet."
      />,
    );

    expect(StyleSheet.flatten(screen.getByText('No messages yet').props.style)).toEqual(
      expect.objectContaining({
        fontSize: 20,
        fontWeight: '700',
        textAlign: 'center',
      }),
    );
    expect(
      StyleSheet.flatten(
        screen.getByText('Looks like you have not started a conversation yet.').props
          .style,
      ),
    ).toEqual(
      expect.objectContaining({
        fontSize: 15,
        lineHeight: 20,
        textAlign: 'center',
      }),
    );
  });

  it('uses the mobile DM bubble colors for feed text cards', () => {
    render(
      <FeedMessageList
        messages={[
          makeTextMessage('msg-other', 'Incoming feed note.', {
            senderId: 'profile-other',
          }),
          makeTextMessage('msg-own', 'My feed note.', {
            senderId: 'profile-current',
          }),
        ]}
        currentProfileId="profile-current"
      />,
    );

    const cards = screen.getAllByTestId('feed-text-card');
    expect(StyleSheet.flatten(cards[0].props.style)).toEqual(
      expect.objectContaining({
        backgroundColor: '#eceffa',
      }),
    );
    expect(StyleSheet.flatten(cards[1].props.style)).toEqual(
      expect.objectContaining({
        backgroundColor: '#e2f0e2',
      }),
    );
  });

  it('loads earlier posts only from the link, with a post skeleton while they load', () => {
    const onLoadMore = jest.fn();
    const messages = [makeTextMessage('msg-1', 'Happy Friday!')];
    const view = render(
      <FeedMessageList
        messages={messages}
        currentProfileId="profile-current"
        onLoadMore={onLoadMore}
      />,
    );

    // Scrolling to the top does not load anything on its own.
    fireEvent.scroll(screen.getByTestId('feed-message-list'), {
      nativeEvent: {
        contentOffset: { y: 0 },
        contentSize: { height: 2000, width: 400 },
        layoutMeasurement: { height: 800, width: 400 },
      },
    });
    expect(onLoadMore).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('Load earlier posts'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    view.rerender(
      <FeedMessageList
        messages={messages}
        currentProfileId="profile-current"
        onLoadMore={onLoadMore}
        loadingOlder
      />,
    );
    expect(screen.getByTestId('feed-older-posts-skeleton')).toBeTruthy();
    expect(screen.queryByLabelText('Load earlier posts')).toBeNull();
  });

  it('renders pending uploads in the footer near latest feed content', () => {
    const onRetryUpload = jest.fn();
    const { UNSAFE_getByType } = render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Happy Friday!')]}
        currentProfileId="profile-current"
        pendingUploads={[
          {
            id: 'pending-1',
            type: 'file',
            attachments: [
              {
                uri: 'file:///tmp/lesson.pdf',
                name: 'lesson.pdf',
                mimeType: 'application/pdf',
              },
            ],
            senderName: 'Tutor',
            createdAt: '2025-01-15T10:31:00Z',
            caption: 'Uploading lesson plan',
            failed: true,
          },
        ]}
        onRetryUpload={onRetryUpload}
      />,
    );

    const list = UNSAFE_getByType(FlatList);
    expect(list.props.ListHeaderComponent).toBeUndefined();
    expect(list.props.ListFooterComponent).toBeTruthy();
    expect(screen.getByText('Uploading lesson plan')).toBeTruthy();

    fireEvent.press(screen.getByText('Failed to send · tap to retry'));
    expect(onRetryUpload).toHaveBeenCalledWith('pending-1');
  });

  it('shows sender presence on feed avatars', () => {
    mockUseOnlineProfileIds.mockReturnValue(new Map([['profile-1', 'online']]));

    render(
      <FeedMessageList
        messages={[
          makeTextMessage('msg-1', 'I am online.', {
            presence: { state: {}, liveStatus: 'offline', displayStatus: 'offline' },
          }),
        ]}
        currentProfileId="profile-current"
      />,
    );

    expect(screen.getByTestId('message-avatar-presence')).toBeTruthy();
    expect(screen.getByText('Tutor')).toBeTruthy();
    expect(screen.queryByText('Tutor · Online')).toBeNull();
    expect(mockUseOnlineProfileIds).toHaveBeenCalledWith('org-1', 'profile-current', [
      'profile-1',
    ]);
  });

  it('uses emoji reactions and reply counts without share actions', () => {
    const thread = {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-1' },
      stats: { messageCount: 2, lastReplyAt: '2025-01-15T10:35:00Z' },
      participants: [],
    } as unknown as ThreadVM;

    render(
      <FeedMessageList
        messages={[
          makeTextMessage('msg-1', 'React to this.', {
            thread,
            reactions: [{ emoji: '👍', count: 3, reactedByMe: true }],
          }),
        ]}
        currentProfileId="profile-current"
      />,
    );

    expect(screen.getByText('👍')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByLabelText('Add emoji reaction')).toBeTruthy();
    expect(screen.getByText('2 replies')).toBeTruthy();
    expect(screen.queryByText('Share')).toBeNull();
  });

  it('shows Reply text on main feed messages but not thread reply cards', async () => {
    const thread = {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-threaded' },
      stats: { messageCount: 1, lastReplyAt: '2025-01-15T10:35:00Z' },
      participants: [],
    } as unknown as ThreadVM;
    mockFetchThreadMessages.mockResolvedValue([
      makeTextMessage('reply-1', 'Thread reply.', {
        senderId: 'profile-2',
        senderName: 'Taras H',
      }),
    ]);

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Main message.', { thread: undefined })]}
        currentProfileId="profile-current"
      />,
    );

    expect(screen.getByText('Reply')).toBeTruthy();

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-threaded', 'Threaded message.', { thread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
      />,
    );

    await waitFor(() => {
      const commentCard = within(screen.getByTestId('feed-comment-card'));
      const metadata = within(screen.getByTestId('feed-comment-metadata'));
      const bubble = within(screen.getByTestId('feed-comment-bubble'));
      expect(commentCard.getByLabelText('Reply to thread')).toBeTruthy();
      expect(commentCard.queryByText('Reply')).toBeNull();
      expect(commentCard.queryByText('Tutor')).toBeNull();
      expect(metadata.getByText('Taras H')).toBeTruthy();
      expect(bubble.getByText('Thread reply.')).toBeTruthy();
      expect(bubble.queryByText('Taras H')).toBeNull();
    });
  });

  it('stops loading when feed thread replies fail to load', async () => {
    const thread = {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-threaded' },
      stats: { messageCount: 1, lastReplyAt: '2025-01-15T10:35:00Z' },
      participants: [],
    } as unknown as ThreadVM;
    mockFetchThreadMessages.mockRejectedValueOnce(new Error('network down'));

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-threaded', 'Threaded message.', { thread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load replies.')).toBeTruthy();
    });
    expect(mockReportMobileObservedError).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'mobile.messages.feed_message_list.thread_expand',
      }),
    );
  });

  it('shows a reply button beside the replies pill and lets the reader close the thread', async () => {
    const thread = {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-1' },
      stats: { messageCount: 1, lastReplyAt: '2025-01-15T10:35:00Z' },
      participants: [],
    } as unknown as ThreadVM;
    mockFetchThreadMessages.mockResolvedValue([
      makeTextMessage('reply-1', 'Thread reply.', { senderId: 'profile-2' }),
    ]);
    const onThreadOpen = jest.fn();

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Threaded message.', { thread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
        onThreadOpen={onThreadOpen}
      />,
    );

    expect(await screen.findByText('Thread reply.')).toBeTruthy();
    // The pill reflects the open thread; the reply button beside it opens the composer.
    fireEvent.press(screen.getByLabelText('Hide 1 reply'));
    await waitFor(() => expect(screen.queryByText('Thread reply.')).toBeNull());

    const replyButtons = screen.getAllByLabelText('Reply to thread');
    expect(replyButtons).toHaveLength(1);
    fireEvent.press(replyButtons[0]!);
    expect(onThreadOpen).toHaveBeenCalledWith(
      expect.objectContaining({ ids: expect.objectContaining({ id: 'msg-1' }) }),
    );
  });

  it('opens default threads on a reply skeleton, not a spinner, and holds the scroll position', () => {
    const thread = {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-1' },
      stats: { messageCount: 1, lastReplyAt: '2025-01-15T10:35:00Z' },
      participants: [],
    } as unknown as ThreadVM;
    // Replies still loading.
    mockFetchThreadMessages.mockReturnValue(new Promise(() => {}));

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Threaded message.', { thread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
      />,
    );

    expect(mockFetchThreadMessages).toHaveBeenCalled();
    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
    expect(screen.getByTestId('feed-thread-replies-skeleton')).toBeTruthy();
    expect(
      screen.getByTestId('feed-message-list').props.maintainVisibleContentPosition,
    ).toEqual({ minIndexForVisible: 0 });
  });

  it('shows the feed post skeleton on first load instead of a spinner', () => {
    render(
      <FeedMessageList
        messages={[]}
        loading
        contentInsetTop={40}
        currentProfileId="profile-current"
      />,
    );

    expect(screen.getByTestId('feed-conversation-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('feed-message-list')).toBeNull();
    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
  });

  it('keeps the post skeleton over the feed until it has scrolled into place', () => {
    jest.useFakeTimers();
    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Settled post.')]}
        currentProfileId="profile-current"
      />,
    );

    // Mounted underneath so it can measure and scroll, but still covered.
    expect(screen.getByText('Settled post.')).toBeTruthy();
    expect(screen.getByTestId('feed-conversation-skeleton')).toBeTruthy();
    try {
      // First the list settles (a state update), then the fade runs to the end.
      act(() => jest.advanceTimersByTime(2000));
      act(() => jest.advanceTimersByTime(1000));
      expect(screen.queryByTestId('feed-conversation-skeleton')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('opens profiles only from the avatar or sender name', () => {
    const onProfilePress = jest.fn();

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Tap targets only.')]}
        currentProfileId="profile-current"
        onProfilePress={onProfilePress}
      />,
    );

    fireEvent.press(screen.getByTestId('feed-message-post'));
    expect(onProfilePress).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('Mark T profile name'));
    expect(onProfilePress).toHaveBeenCalledTimes(1);
  });

  it('opens message actions from long press and the more button', () => {
    const onMessageLongPress = jest.fn();

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Actions please.')]}
        currentProfileId="profile-current"
        onMessageLongPress={onMessageLongPress}
      />,
    );

    fireEvent(screen.getByTestId('feed-message-post'), 'longPress');
    expect(onMessageLongPress).toHaveBeenCalledWith(
      expect.objectContaining({ ids: expect.objectContaining({ id: 'msg-1' }) }),
    );

    fireEvent.press(screen.getByLabelText('More message actions'));
    expect(onMessageLongPress).toHaveBeenCalledTimes(2);
  });

  it('renders single, two-image, and collage image grids', () => {
    render(
      <FeedMessageList
        messages={[makeImageMessage(1), makeImageMessage(2), makeImageMessage(5)]}
        currentProfileId="profile-current"
      />,
    );

    expect(screen.getByTestId('feed-image-grid-single')).toBeTruthy();
    expect(screen.getByTestId('feed-image-grid-two')).toBeTruthy();
    expect(screen.getByTestId('feed-image-grid-collage')).toBeTruthy();
    expect(screen.getByText('1+')).toBeTruthy();
  });

  it('renders captions for image, file, and audio feed messages', () => {
    render(
      <FeedMessageList
        messages={[
          makeImageMessage(1),
          makeFileMessage(
            'File caption text that should wrap inside the same bordered caption card as image and audio messages.',
          ),
          makeAudioMessage('Audio caption text.'),
        ]}
        currentProfileId="profile-current"
      />,
    );

    expect(screen.getByText('Photo update')).toBeTruthy();
    expect(
      screen.getByText(
        'File caption text that should wrap inside the same bordered caption card as image and audio messages.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Audio caption text.')).toBeTruthy();
    expect(screen.getByLabelText('Open worksheet.pdf')).toBeTruthy();
    expect(screen.getByLabelText('Play audio')).toBeTruthy();
  });

  it('collapses consecutive thread replies from the same person under one header', async () => {
    const thread = {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-1' },
      stats: { messageCount: 3, lastReplyAt: '2025-01-15T10:40:00Z' },
      participants: [],
    } as unknown as ThreadVM;
    mockFetchThreadMessages.mockResolvedValue([
      makeTextMessage('reply-1', 'Looks better now', {
        senderId: 'profile-2',
        senderName: 'Lura H',
        createdAt: '2025-01-15T10:36:00Z',
      }),
      makeTextMessage('reply-2', 'Ok sir', {
        senderId: 'profile-2',
        senderName: 'Lura H',
        createdAt: '2025-01-15T10:38:00Z',
      }),
      makeTextMessage('reply-3', 'Thanks!', {
        senderId: 'profile-3',
        senderName: 'Taras H',
        createdAt: '2025-01-15T10:39:00Z',
      }),
    ]);

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Hello how are you?', { thread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
      />,
    );

    // Open by default on the latest two replies; reveal the earlier one.
    await waitFor(() => expect(screen.getByText('Ok sir')).toBeTruthy());
    expect(screen.queryByText('Looks better now')).toBeNull();
    fireEvent.press(screen.getByLabelText('View 1 earlier reply'));
    expect(screen.getByText('Looks better now')).toBeTruthy();

    // Lura's two replies share one header; Taras starts a new one.
    expect(screen.getAllByTestId('feed-comment-metadata')).toHaveLength(2);
    // A continued reply has no avatar or indent: its bubble starts under the avatar above.
    expect(screen.getAllByLabelText('Lura H profile avatar')).toHaveLength(1);
    expect(screen.getAllByText('Lura H')).toHaveLength(1);

    // Only the last reply of each run shows the reaction/reply controls.
    const cards = screen.getAllByTestId('feed-comment-card');
    expect(within(cards[0]!).queryByLabelText('Add emoji reaction')).toBeNull();
    expect(within(cards[1]!).getByLabelText('Add emoji reaction')).toBeTruthy();
    expect(within(cards[2]!).getByLabelText('Add emoji reaction')).toBeTruthy();

    // Thread line: one curved branch per author, and the line runs only down
    // to the last branch (past Lura's two replies, not below Taras's).
    expect(screen.getAllByTestId('thread-branch')).toHaveLength(2);
    expect(screen.getAllByTestId('thread-line')).toHaveLength(2);
  });

  it('renders fetched thread replies as comment cards', async () => {
    const thread = {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-1' },
      stats: { messageCount: 1, lastReplyAt: '2025-01-15T10:35:00Z' },
      participants: [],
    } as unknown as ThreadVM;
    mockFetchThreadMessages.mockResolvedValue([
      makeTextMessage('reply-1', 'That was fast.', {
        senderId: 'profile-2',
        senderName: 'Taras H',
      }),
    ]);
    const onReactionToggle = jest.fn();
    const onThreadOpen = jest.fn();

    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Photo update', { thread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
        onReactionToggle={onReactionToggle}
        onThreadOpen={onThreadOpen}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('feed-comment-card')).toBeTruthy();
      expect(screen.getByText('That was fast.')).toBeTruthy();
    });

    const commentCard = within(screen.getByTestId('feed-comment-card'));
    expect(commentCard.getByLabelText('Add emoji reaction')).toBeTruthy();
    expect(commentCard.getByLabelText('Reply to thread')).toBeTruthy();

    fireEvent.press(commentCard.getByLabelText('Reply to thread'));
    expect(onThreadOpen).toHaveBeenCalledWith(
      expect.objectContaining({ ids: expect.objectContaining({ id: 'msg-1' }) }),
    );

    fireEvent.press(commentCard.getByLabelText('Add emoji reaction'));
    await waitFor(() => expect(screen.getByLabelText('Gestures')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Gestures'));
    await waitFor(() => expect(screen.getAllByText('👍')[0]).toBeTruthy());
    fireEvent.press(screen.getAllByText('👍')[0]);
    expect(onReactionToggle).toHaveBeenCalledWith('reply-1', '👍');
    expect(commentCard.getByText('👍')).toBeTruthy();
    expect(commentCard.getByText('1')).toBeTruthy();
  });
});

describe('FeedMessageList thread reply focus (enableThreadReplyFocus)', () => {
  const unreadThread = {
    ids: { id: 'thread-1', orgId: 'org-1' },
    parent: { messageId: 'msg-1' },
    stats: { messageCount: 2, lastReplyAt: '2025-01-15T10:35:00Z' },
    participants: [],
    readState: { threadId: 'thread-1', unreadCount: 1, lastReadMessageId: 'reply-1' },
  } as unknown as ThreadVM;

  beforeEach(() => {
    mockFetchThreadMessages.mockReset();
    mockMarkThreadRead.mockReset();
    mockUseOnlineProfileIds.mockReturnValue(new Map());
    mockFetchThreadMessages.mockResolvedValue([
      makeTextMessage('reply-1', 'Seen before.', { senderId: 'profile-2' }),
      makeTextMessage('reply-2', 'Brand new.', { senderId: 'profile-2' }),
    ]);
  });

  it('opens threads with unread replies and tags the new reply', async () => {
    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Update', { thread: unreadThread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
        enableThreadReplyFocus
      />,
    );

    expect(await screen.findByText('Brand new.')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getAllByTestId('feed-comment-new-badge')).toHaveLength(1),
    );
    expect(screen.queryByTestId('feed-thread-unread-dot')).toBeNull();
  });

  it('opens the thread a notification points at and highlights the reply', async () => {
    const readThread = {
      ...unreadThread,
      readState: { threadId: 'thread-1', unreadCount: 0, lastReadMessageId: 'reply-2' },
    } as unknown as ThreadVM;
    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Update', { thread: readThread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
        enableThreadReplyFocus
        focusThreadId="thread-1"
        focusReplyId="reply-2"
      />,
    );

    const highlighted = await screen.findByTestId('feed-comment-highlighted');
    expect(within(highlighted).getByText('Brand new.')).toBeTruthy();
  });

  it('opens threads by default without "New" tags when the flag is off', async () => {
    render(
      <FeedMessageList
        messages={[makeTextMessage('msg-1', 'Update', { thread: unreadThread })]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
        focusThreadId="thread-1"
      />,
    );

    expect(await screen.findByText('Brand new.')).toBeTruthy();
    expect(screen.queryByTestId('feed-comment-new-badge')).toBeNull();
  });
});

describe('FeedMessageList thread previews', () => {
  beforeEach(() => {
    mockFetchThreadMessages.mockReset();
    mockFetchThreadMessages.mockResolvedValue([]);
    mockUseOnlineProfileIds.mockReset();
    mockUseOnlineProfileIds.mockReturnValue(new Map());
  });

  function previewThread(previewIds: string[], messageCount: number): ThreadVM {
    return {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: { messageId: 'msg-threaded' },
      stats: { messageCount, lastReplyAt: '2025-01-15T10:35:00Z' },
      participants: [],
      previewReplies: previewIds.map((id, index) =>
        makeTextMessage(id, `Preview ${id}.`, {
          senderId: 'profile-2',
          senderName: 'Taras H',
          createdAt: `2025-01-15T10:3${index + 1}:00Z`,
        }),
      ),
    } as unknown as ThreadVM;
  }

  it('renders an open thread from its preview without fetching replies', () => {
    render(
      <FeedMessageList
        messages={[
          makeTextMessage('msg-threaded', 'Threaded message.', {
            thread: previewThread(['r1', 'r2'], 2),
          }),
        ]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
      />,
    );

    expect(screen.getByText('Preview r1.')).toBeTruthy();
    expect(screen.getByText('Preview r2.')).toBeTruthy();
    expect(mockFetchThreadMessages).not.toHaveBeenCalled();
    expect(screen.queryByTestId('feed-thread-view-earlier')).toBeNull();
  });

  it('fetches the rest of the thread only when earlier replies are asked for', async () => {
    mockFetchThreadMessages.mockResolvedValueOnce(
      ['r0', 'r1', 'r2'].map((id) =>
        makeTextMessage(id, `Full ${id}.`, { senderId: 'profile-2' }),
      ),
    );
    render(
      <FeedMessageList
        messages={[
          makeTextMessage('msg-threaded', 'Threaded message.', {
            thread: previewThread(['r1', 'r2'], 3),
          }),
        ]}
        channelId="channel-1"
        currentProfileId="profile-current"
        currentAccountId="account-1"
      />,
    );

    expect(screen.getByLabelText('View 1 earlier reply')).toBeTruthy();
    expect(mockFetchThreadMessages).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('feed-thread-view-earlier'));

    expect(await screen.findByText('Full r0.')).toBeTruthy();
    expect(mockFetchThreadMessages).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('feed-thread-view-earlier')).toBeNull();
  });
});
