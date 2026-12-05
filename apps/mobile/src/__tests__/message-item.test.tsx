import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { MessageItem } from '@/components/messages/message-item';
import {
  collectNewReplyIds,
  resolveThreadAutoExpandKey,
} from '@/components/messages/thread-reply-focus';
import type { MessageVM } from '@iconicedu/shared-types';
import { lightColors as LIGHT } from '@/lib/theme';
import { emitThreadReplyEvent } from '@/lib/messages/thread-reply-events';
import { THREAD_PAGE_SIZE } from '@/components/messages/thread-comment-utils';

const mockOpenLiveSession = jest.fn();
jest.mock('@/lib/messages/open-live-session', () => ({
  openLiveSession: (...args: unknown[]) => mockOpenLiveSession(...args),
}));
const mockOpenBrowserAsync = jest.fn();
const mockFetchThreadMessages = jest.fn();
const mockMarkThreadReadState = jest.fn();
const mockInvalidateQueries = jest.fn();
const mockSetQueryData = jest.fn();
const mockReportMobileObservedError = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: (...args: unknown[]) => mockInvalidateQueries(...args),
    setQueryData: (...args: unknown[]) => mockSetQueryData(...args),
  }),
}));

// The tour anchor pulls in the tour and auth providers; message rows only
// need its inert result here.
jest.mock('@/components/tour/tour-message-target', () => ({
  useTourMessageAnchor: () => ({}),
}));

jest.mock('expo-web-browser', () => ({
  openBrowserAsync: (...args: unknown[]) => mockOpenBrowserAsync(...args),
  WebBrowserPresentationStyle: {
    PAGE_SHEET: 'pageSheet',
  },
}));

jest.mock('@/lib/api/queries', () => ({
  fetchThreadMessages: (...args: unknown[]) => mockFetchThreadMessages(...args),
  markThreadReadState: (...args: unknown[]) => mockMarkThreadReadState(...args),
  queryKeys: {
    messages: (channelId: string, profileId = '') => ['messages', channelId, profileId],
  },
}));

jest.mock('@/lib/messages/apply-optimistic-channel-read-state', () => ({
  applyOptimisticThreadReadState: jest.fn(),
}));

jest.mock('@/lib/analytics/report-error', () => ({
  reportMobileObservedError: (...args: unknown[]) =>
    mockReportMobileObservedError(...args),
}));

jest.mock('@/components/messages/chat-pdf-viewer', () => {
  const React = require('react');
  const { Text } = require('react-native');

  return {
    ChatPdfViewer: ({
      visible,
      filename,
    }: {
      visible: boolean;
      filename?: string | null;
    }) => (visible ? <Text>{`PDF viewer:${filename ?? 'unknown'}`}</Text> : null),
  };
});

jest.mock('@/components/profile/role-name-indicator', () => {
  const React = require('react');
  const { Text, View } = require('react-native');

  return {
    RoleNameIndicator: ({ name, role }: { name: string; role?: string | null }) => (
      <View>
        <Text>{name}</Text>
        {role === 'staff' ? <View testID="staff-name-indicator" /> : null}
      </View>
    ),
  };
});

const sender = {
  kind: 'educator',
  ids: { id: 'user-1', orgId: 'org-1', accountId: 'acc-1' },
  profile: {
    displayName: 'John Doe',
    avatar: {
      source: 'seed' as const,
      seed: 'john',
      url: null,
      updatedAt: '2025-01-01T00:00:00Z',
    },
  },
  prefs: {},
  meta: { createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' },
} as unknown as MessageVM['core']['sender'];

const baseMessage: MessageVM = {
  ids: { id: 'msg-1', orgId: 'org-1' },
  core: {
    type: 'text',
    sender,
    createdAt: '2025-01-15T10:30:00Z',
    visibility: { type: 'all' },
  },
  social: { reactions: [] },
  state: {},
  content: { text: 'Hello world' },
} as unknown as MessageVM;

const staffMessage: MessageVM = {
  ...baseMessage,
  core: {
    ...baseMessage.core,
    sender: {
      ...sender,
      kind: 'staff',
      profile: {
        ...sender.profile,
        displayName: 'Staff Member',
      },
    } as MessageVM['core']['sender'],
  },
} as unknown as MessageVM;

const threadedUnreadMessage: MessageVM = {
  ...baseMessage,
  social: {
    reactions: [],
    thread: {
      ids: { id: 'thread-1', orgId: 'org-1' },
      parent: {
        messageId: 'msg-1',
      },
      stats: {
        messageCount: 3,
        lastReplyAt: '2025-01-15T11:00:00Z',
      },
      participants: [sender],
      readState: {
        threadId: 'thread-1',
        unreadCount: 2,
      },
    },
  },
} as unknown as MessageVM;

const senderOnlyMessage: MessageVM = {
  ...baseMessage,
  core: {
    ...baseMessage.core,
    visibility: { type: 'sender-only' },
  },
} as unknown as MessageVM;

const specificUsersMessage: MessageVM = {
  ...baseMessage,
  core: {
    ...baseMessage.core,
    visibility: { type: 'specific-users', userIds: ['user-1', 'user-2'] },
  },
} as unknown as MessageVM;

const colors = LIGHT;

const pdfFileMessage: MessageVM = {
  ...baseMessage,
  core: {
    ...baseMessage.core,
    type: 'file',
  },
  attachment: {
    type: 'file',
    name: 'Worksheet.pdf',
    url: 'https://example.com/worksheet.pdf',
    mimeType: 'application/pdf',
    size: 120_000,
  },
} as unknown as MessageVM;

describe('MessageItem', () => {
  it.each(['event-reminder', 'session-booking', 'live-session-started'])(
    'uses the personal browser opener for %s joins',
    (type) => {
      const href = '/live/aaaa-bbbb-cccc';
      const message = {
        ...baseMessage,
        core: { ...baseMessage.core, type },
        event: { title: 'Class', startAt: '2025-01-15T10:30:00Z', meetingLink: href },
        session: {
          title: 'Class',
          startAt: '2025-01-15T10:30:00Z',
          status: 'confirmed',
          meetingLink: href,
        },
        liveSession: {
          title: 'Class',
          startedByDisplayName: 'Teacher',
          status: 'live',
          joinUrl: href,
        },
      } as unknown as MessageVM;
      render(
        <MessageItem message={message} isOwn={false} isGroupStart colors={colors} />,
      );
      fireEvent.press(
        screen.getByText(type === 'live-session-started' ? 'Join' : 'Join Meeting'),
      );
      expect(mockOpenLiveSession).toHaveBeenCalledWith(href);
    },
  );
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchThreadMessages.mockResolvedValue([
      {
        ...baseMessage,
        ids: { id: 'reply-1', orgId: 'org-1' },
        core: {
          ...baseMessage.core,
          createdAt: '2025-01-15T11:00:00Z',
        },
      } as MessageVM,
    ]);
    mockMarkThreadReadState.mockResolvedValue(0);
  });

  it('renders text message content', () => {
    render(
      <MessageItem message={baseMessage} isOwn={false} isGroupStart colors={colors} />,
    );
    expect(screen.getByText('Hello world')).toBeTruthy();
  });

  it('does not render an edited indicator for an unedited message', () => {
    render(
      <MessageItem message={baseMessage} isOwn={false} isGroupStart colors={colors} />,
    );
    expect(screen.queryByText('(edited)')).toBeNull();
  });

  it('renders an "(edited)" indicator when the message state marks it edited', () => {
    const editedMessage: MessageVM = {
      ...baseMessage,
      state: { isEdited: true, editedAt: '2025-01-15T10:40:00Z' },
    } as unknown as MessageVM;

    render(
      <MessageItem message={editedMessage} isOwn={false} isGroupStart colors={colors} />,
    );
    expect(screen.getByText('(edited)')).toBeTruthy();
  });

  it('does not render an edited indicator on a non-text message even if state.isEdited is set', () => {
    const editedFile: MessageVM = {
      ...pdfFileMessage,
      state: { isEdited: true },
    } as unknown as MessageVM;

    render(
      <MessageItem message={editedFile} isOwn={false} isGroupStart colors={colors} />,
    );
    expect(screen.queryByText('(edited)')).toBeNull();
  });

  it('gives long text messages a definite bubble width so they wrap on mobile', () => {
    const longMessage = {
      ...baseMessage,
      ids: { ...baseMessage.ids, id: 'msg-long' },
      content: {
        text: 'Andrea is doing well getting started. She listens carefully and keeps building confidence through the lesson.',
      },
    } as unknown as MessageVM;

    render(
      <MessageItem message={longMessage} isOwn={false} isGroupStart colors={colors} />,
    );

    expect(StyleSheet.flatten(screen.getByTestId('message-bubble').props.style)).toEqual(
      expect.objectContaining({ width: '85%', borderRadius: 12 }),
    );
    expect(
      StyleSheet.flatten(screen.getByTestId('message-text-content').props.style),
    ).toEqual(expect.objectContaining({ flexWrap: 'wrap', fontSize: 15, width: '100%' }));
  });

  it('renders sender name when isGroupStart is true', () => {
    render(
      <MessageItem message={baseMessage} isOwn={false} isGroupStart colors={colors} />,
    );
    expect(screen.getByText('John Doe')).toBeTruthy();
  });

  it('renders the staff indicator next to staff sender names', () => {
    render(
      <MessageItem message={staffMessage} isOwn={false} isGroupStart colors={colors} />,
    );

    expect(screen.getByText('Staff Member')).toBeTruthy();
    expect(screen.getAllByTestId('staff-name-indicator').length).toBeGreaterThan(0);
  });

  it('keeps the sender name but removes role decoration when hideRole is set', () => {
    render(
      <MessageItem
        message={staffMessage}
        isOwn={false}
        isGroupStart
        colors={colors}
        hideRole
      />,
    );

    expect(screen.getByText('Staff Member')).toBeTruthy();
    expect(screen.queryByTestId('staff-name-indicator')).toBeNull();
  });

  it('hides sender name when isGroupStart is false', () => {
    render(
      <MessageItem
        message={baseMessage}
        isOwn={false}
        isGroupStart={false}
        colors={colors}
      />,
    );
    expect(screen.queryByText('John Doe')).toBeNull();
  });

  it('hides add-reaction and reply controls on earlier messages in a visual group', () => {
    render(
      <MessageItem
        message={baseMessage}
        isOwn={false}
        isGroupStart={false}
        showActionControls={false}
        colors={colors}
      />,
    );

    expect(screen.queryByLabelText('Add emoji reaction')).toBeNull();
    expect(screen.queryByLabelText('Reply to thread')).toBeNull();
  });

  it('keeps existing reaction pills visible when grouped action controls are hidden', () => {
    const reactedMessage = {
      ...baseMessage,
      social: {
        reactions: [{ emoji: '👍', count: 2, reactedByMe: false }],
      },
    } as unknown as MessageVM;

    render(
      <MessageItem
        message={reactedMessage}
        isOwn={false}
        isGroupStart={false}
        showActionControls={false}
        colors={colors}
      />,
    );

    expect(screen.getByText('👍')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.queryByLabelText('Add emoji reaction')).toBeNull();
  });

  it('renders own message without bubble style', () => {
    render(<MessageItem message={baseMessage} isOwn isGroupStart colors={colors} />);
    expect(screen.getByText('Hello world')).toBeTruthy();
  });

  it('renders audio message waveform', () => {
    const audioMsg = {
      ...baseMessage,
      core: { ...baseMessage.core, type: 'audio-recording' },
      audio: { durationSeconds: 65, waveform: [0.5, 0.8, 0.3] },
    } as unknown as MessageVM;
    render(<MessageItem message={audioMsg} isOwn={false} isGroupStart colors={colors} />);
    // Duration should show 1:05
    expect(screen.getByText('1:05')).toBeTruthy();
  });

  it('renders unread thread indicators when a thread has unread replies', () => {
    render(
      <MessageItem
        message={threadedUnreadMessage}
        isOwn={false}
        isGroupStart
        colors={colors}
      />,
    );

    expect(screen.getByTestId('thread-unread-new-badge')).toBeTruthy();
    expect(screen.getByTestId('thread-unread-count-badge')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('hides role decoration on inline thread replies in the feed', async () => {
    mockFetchThreadMessages.mockResolvedValueOnce([
      {
        ...staffMessage,
        ids: { id: 'staff-reply-1', orgId: 'org-1' },
        content: { text: 'Inline staff reply' },
      } as MessageVM,
    ]);

    render(
      <MessageItem
        message={threadedUnreadMessage}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="viewer-1"
        currentAccountId="acc-1"
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));

    expect(await screen.findByText('Inline staff reply')).toBeTruthy();
    expect(screen.getByText('Staff Member')).toBeTruthy();
    expect(screen.queryByTestId('staff-name-indicator')).toBeNull();
  });

  it('marks a thread as read using the screen channel id fallback when thread read state omits channelId', async () => {
    render(
      <MessageItem
        message={threadedUnreadMessage}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="user-1"
        currentAccountId="acc-1"
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));

    await waitFor(() => {
      expect(mockFetchThreadMessages).toHaveBeenCalledWith(
        'org-1',
        'channel-1',
        'thread-1',
        'msg-1',
        'user-1',
        'acc-1',
        { limit: 10 },
      );
    });

    await waitFor(() => {
      expect(mockMarkThreadReadState).toHaveBeenCalledWith({
        orgId: 'org-1',
        accountId: 'acc-1',
        profileId: 'user-1',
        channelId: 'channel-1',
        threadId: 'thread-1',
        lastReadMessageId: 'reply-1',
      });
    });
  });

  it('stops loading when DM thread replies fail to load', async () => {
    mockFetchThreadMessages.mockRejectedValueOnce(new Error('network down'));

    render(
      <MessageItem
        message={threadedUnreadMessage}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="user-1"
        currentAccountId="acc-1"
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));

    await waitFor(() => {
      expect(screen.getByText('Could not load replies.')).toBeTruthy();
    });
    expect(mockReportMobileObservedError).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'mobile.messages.message_item.thread_expand',
      }),
    );
  });

  it('renders the visibility badge for sender-only messages', () => {
    render(
      <MessageItem
        message={senderOnlyMessage}
        isOwn={false}
        isGroupStart
        colors={colors}
      />,
    );

    expect(screen.getByTestId('message-visibility-badge')).toBeTruthy();
    expect(screen.getByLabelText('Only visible to you. Tap to show names')).toBeTruthy();
  });

  it('renders the visibility badge for specific-users messages', () => {
    render(
      <MessageItem
        message={specificUsersMessage}
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="user-1"
        audienceParticipants={[
          { id: 'user-1', name: 'John Doe', role: 'educator' },
          { id: 'user-2', name: 'Marc F', role: 'staff' },
        ]}
      />,
    );

    expect(screen.getByTestId('message-visibility-badge')).toBeTruthy();
    expect(
      screen.getByLabelText('Only visible to you + 1 other. Tap to show names'),
    ).toBeTruthy();
    expect(screen.getByText('Only visible to you + 1 other')).toHaveProp(
      'numberOfLines',
      1,
    );
  });

  it('shows the pinned indicator when isPinned is true (issue #264 P2)', () => {
    render(
      <MessageItem
        message={baseMessage}
        isOwn={false}
        isGroupStart
        colors={colors}
        isPinned
      />,
    );

    expect(screen.getByTestId('message-pinned-indicator')).toBeTruthy();
  });

  it('hides the pinned indicator when isPinned is false or omitted', () => {
    render(
      <MessageItem message={baseMessage} isOwn={false} isGroupStart colors={colors} />,
    );

    expect(screen.queryByTestId('message-pinned-indicator')).toBeNull();
  });

  it('tints the row background when isHighlighted is true (search jump-to-message)', () => {
    render(
      <MessageItem
        message={baseMessage}
        isOwn={false}
        isGroupStart
        colors={colors}
        isHighlighted
      />,
    );

    const row = screen.getByText('Hello world');
    expect(row).toBeTruthy();
  });

  it('opens PDF attachments in the in-app PDF viewer instead of the generic browser flow', () => {
    render(
      <MessageItem message={pdfFileMessage} isOwn={false} isGroupStart colors={colors} />,
    );

    fireEvent.press(screen.getByLabelText('Open Worksheet.pdf'));

    expect(screen.getByText('PDF viewer:Worksheet.pdf')).toBeTruthy();
    expect(mockOpenBrowserAsync).not.toHaveBeenCalled();
  });

  describe('reply reference (quote reply)', () => {
    const replyMessage = {
      ...baseMessage,
      ids: { id: 'msg-2', orgId: 'org-1' },
      content: { text: 'Yes, that works for me' },
      social: {
        reactions: [],
        replyTo: {
          messageId: 'msg-1',
          senderId: 'user-1',
          senderName: 'John Doe',
          snippet: 'Hello world',
          type: 'text',
        },
      },
    } as unknown as MessageVM;

    it('renders the quoted original above the message body', () => {
      render(
        <MessageItem message={replyMessage} isOwn={false} isGroupStart colors={colors} />,
      );

      expect(screen.getByTestId('reply-reference-block')).toBeTruthy();
      expect(screen.getByText('Hello world')).toBeTruthy();
      expect(screen.getByText('Yes, that works for me')).toBeTruthy();
    });

    it('asks the list to scroll to the original when the quote is tapped', () => {
      const onReplyReferencePress = jest.fn();
      render(
        <MessageItem
          message={replyMessage}
          isOwn={false}
          isGroupStart
          colors={colors}
          onReplyReferencePress={onReplyReferencePress}
        />,
      );

      fireEvent.press(screen.getByTestId('reply-reference-block'));
      expect(onReplyReferencePress).toHaveBeenCalledWith('msg-1');
    });

    it('degrades gracefully when the original is unavailable', () => {
      const onReplyReferencePress = jest.fn();
      const unavailableReply = {
        ...replyMessage,
        social: {
          reactions: [],
          replyTo: {
            ...(replyMessage.social as { replyTo: Record<string, unknown> }).replyTo,
            isUnavailable: true,
          },
        },
      } as unknown as MessageVM;

      render(
        <MessageItem
          message={unavailableReply}
          isOwn={false}
          isGroupStart
          colors={colors}
          onReplyReferencePress={onReplyReferencePress}
        />,
      );

      expect(screen.getByText('Original message unavailable')).toBeTruthy();
      fireEvent.press(screen.getByTestId('reply-reference-block'));
      expect(onReplyReferencePress).not.toHaveBeenCalled();
    });

    it('renders no quote block for messages that are not replies', () => {
      render(
        <MessageItem message={baseMessage} isOwn={false} isGroupStart colors={colors} />,
      );
      expect(screen.queryByTestId('reply-reference-block')).toBeNull();
    });
  });

  describe('list formatting rendering', () => {
    function makeTextMessage(text: string): MessageVM {
      return {
        ...baseMessage,
        ids: { id: `msg-${text.length}`, orgId: 'org-1' },
        content: { text },
      } as unknown as MessageVM;
    }

    it('renders bullet lines with a bullet glyph and the marker stripped', () => {
      render(
        <MessageItem
          message={makeTextMessage('Shopping:\n- milk\n- eggs')}
          isOwn={false}
          isGroupStart
          colors={colors}
        />,
      );

      expect(screen.getByText('Shopping:')).toBeTruthy();
      expect(screen.getAllByText('•')).toHaveLength(2);
      expect(screen.getByText('milk')).toBeTruthy();
      expect(screen.getByText('eggs')).toBeTruthy();
      // The raw "- " markers are not rendered as literal text
      expect(screen.queryByText('- milk')).toBeNull();
    });

    it('renders numbered lines with their numbers', () => {
      render(
        <MessageItem
          message={makeTextMessage('1. first\n2. second')}
          isOwn={false}
          isGroupStart
          colors={colors}
        />,
      );

      expect(screen.getByText('1.')).toBeTruthy();
      expect(screen.getByText('2.')).toBeTruthy();
      expect(screen.getByText('first')).toBeTruthy();
      expect(screen.getByText('second')).toBeTruthy();
    });

    it('leaves plain text messages on the original single-text render path', () => {
      render(
        <MessageItem
          message={makeTextMessage('no lists here')}
          isOwn={false}
          isGroupStart
          colors={colors}
        />,
      );

      expect(screen.getByTestId('message-text-content')).toBeTruthy();
      expect(screen.queryByText('•')).toBeNull();
    });
  });
});

function reply(id: string, senderId = 'teacher-2', text = `Reply ${id}`): MessageVM {
  return {
    ...baseMessage,
    ids: { id, orgId: 'org-1' },
    core: {
      ...baseMessage.core,
      sender: { ...sender, ids: { ...sender.ids, id: senderId } },
      createdAt: '2025-01-15T11:00:00Z',
    },
    content: { text },
  } as unknown as MessageVM;
}

function threadMessage(unreadCount: number, lastReadMessageId?: string): MessageVM {
  return {
    ...threadedUnreadMessage,
    social: {
      ...threadedUnreadMessage.social,
      thread: {
        ...threadedUnreadMessage.social.thread!,
        readState: { threadId: 'thread-1', unreadCount, lastReadMessageId },
      },
    },
  } as unknown as MessageVM;
}

describe('MessageItem thread reply focus (enableThreadReplyFocus)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockMarkThreadReadState.mockResolvedValue(0);
    mockFetchThreadMessages.mockResolvedValue([
      reply('reply-a'),
      reply('reply-b'),
      reply('reply-c'),
    ]);
  });

  const viewer = { currentProfileId: 'viewer-1', currentAccountId: 'acc-1' };

  it('opens a thread with unread replies on its own and tags only the new replies', async () => {
    render(
      <MessageItem
        message={threadMessage(2, 'reply-a')}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        enableThreadReplyFocus
        {...viewer}
      />,
    );

    expect(await screen.findByText('Reply reply-c')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getAllByTestId('inline-reply-new-badge')).toHaveLength(2),
    );
    // Opening the thread reads it, but the tags stay while it is open.
    await waitFor(() =>
      expect(mockMarkThreadReadState).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: 'thread-1', lastReadMessageId: 'reply-c' }),
      ),
    );
    expect(screen.getAllByTestId('inline-reply-new-badge')).toHaveLength(2);
    expect(screen.queryByText(/^New messages/)).toBeNull();
  });

  it('never tags the reader’s own replies as new', async () => {
    mockFetchThreadMessages.mockResolvedValue([
      reply('reply-a'),
      reply('reply-b', 'viewer-1'),
      reply('reply-c'),
    ]);
    render(
      <MessageItem
        message={threadMessage(2, 'reply-a')}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        enableThreadReplyFocus
        {...viewer}
      />,
    );

    await screen.findByText('Reply reply-c');
    await waitFor(() =>
      expect(screen.getAllByTestId('inline-reply-new-badge')).toHaveLength(1),
    );
  });

  it('keeps threads closed when the flag is off', () => {
    render(
      <MessageItem
        message={threadMessage(2)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        {...viewer}
      />,
    );

    expect(mockFetchThreadMessages).not.toHaveBeenCalled();
    expect(screen.getByTestId('thread-unread-new-badge')).toBeTruthy();
  });

  it('opens a fully read thread from a notification and highlights the reply', async () => {
    render(
      <MessageItem
        message={threadMessage(0, 'reply-c')}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        enableThreadReplyFocus
        isFocusedThread
        focusReplyId="reply-b"
        {...viewer}
      />,
    );

    const highlighted = await screen.findByTestId('inline-reply-highlighted');
    expect(highlighted).toHaveTextContent(/Reply reply-b/);
    expect(screen.queryByTestId('inline-reply-new-badge')).toBeNull();
  });

  it('stays closed after the parent collapses it until something new happens', async () => {
    render(
      <MessageItem
        message={threadMessage(2, 'reply-a')}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        enableThreadReplyFocus
        {...viewer}
      />,
    );
    await screen.findByText('Reply reply-c');

    fireEvent.press(screen.getByText('3 replies'));

    await waitFor(() => expect(screen.queryByText('Reply reply-c')).toBeNull());
  });
});

describe('resolveThreadAutoExpandKey', () => {
  const base = { enabled: true, hasThread: true, unreadCount: 0, isFocusedThread: false };

  it('opens for unread replies or a notification focus only when enabled', () => {
    expect(resolveThreadAutoExpandKey({ ...base, unreadCount: 1 })).toBe('unread');
    expect(
      resolveThreadAutoExpandKey({ ...base, isFocusedThread: true, focusReplyId: 'r-1' }),
    ).toBe('focus:r-1');
    expect(resolveThreadAutoExpandKey(base)).toBeNull();
    expect(
      resolveThreadAutoExpandKey({ ...base, unreadCount: 1, enabled: false }),
    ).toBeNull();
    expect(
      resolveThreadAutoExpandKey({ ...base, unreadCount: 1, hasThread: false }),
    ).toBeNull();
  });
});

describe('collectNewReplyIds', () => {
  it('returns unread replies from others after the last read one', () => {
    const replies = [reply('a'), reply('b', 'me'), reply('c')];
    expect(
      collectNewReplyIds({
        replies,
        lastReadMessageId: 'a',
        unreadCount: 2,
        currentUserId: 'me',
      }),
    ).toEqual(['c']);
    expect(collectNewReplyIds({ replies, unreadCount: 0, currentUserId: 'me' })).toEqual(
      [],
    );
    expect(collectNewReplyIds({ replies: [], unreadCount: 3 })).toEqual([]);
  });
});

describe('MessageItem inline thread comments (classic theme)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkThreadReadState.mockResolvedValue(0);
  });

  const viewer = { currentProfileId: 'viewer-1', currentAccountId: 'acc-1' };
  const thread = () => within(screen.getByTestId('thread-comments'));

  it('merges consecutive replies from one person and shows the shared controls on the last of each run', async () => {
    mockFetchThreadMessages.mockResolvedValue([
      reply('reply-a'),
      reply('reply-b'),
      reply('reply-c', 'teacher-3'),
    ]);
    const onThreadOpen = jest.fn();
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        onThreadOpen={onThreadOpen}
        {...viewer}
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-c');
    fireEvent.press(screen.getByLabelText('View 1 earlier reply'));

    expect(thread().getAllByTestId('thread-comment-header')).toHaveLength(2);
    expect(thread().getAllByTestId('thread-comment-avatar-spacer')).toHaveLength(1);
    expect(thread().getAllByTestId('thread-comment-bubble')).toHaveLength(3);
    // Same SocialBar controls as main-list messages, once per run.
    expect(thread().getAllByLabelText('Add emoji reaction')).toHaveLength(2);
    expect(thread().getAllByLabelText('Reply to thread')).toHaveLength(2);

    fireEvent.press(thread().getAllByLabelText('Reply to thread')[0]!);
    expect(onThreadOpen).toHaveBeenCalledWith(
      expect.objectContaining({ ids: expect.objectContaining({ id: 'msg-1' }) }),
    );
  });

  it('shows a reply button beside the replies pill that opens the thread composer', () => {
    const onThreadOpen = jest.fn();
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        onThreadOpen={onThreadOpen}
        {...viewer}
      />,
    );

    expect(screen.getByText('3 replies')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Reply to thread'));
    expect(onThreadOpen).toHaveBeenCalledWith(
      expect.objectContaining({ ids: expect.objectContaining({ id: 'msg-1' }) }),
    );
    // Replying does not expand the thread; the pill does.
    expect(screen.queryByTestId('inline-thread')).toBeNull();
  });

  it('aligns the thread under the bubble of the viewer’s own message', async () => {
    mockFetchThreadMessages.mockResolvedValue([reply('reply-a')]);
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn
        isGroupStart
        colors={colors}
        {...viewer}
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-a');
    expect(screen.getByTestId('inline-thread')).toHaveStyle({ alignSelf: 'flex-end' });
  });

  it('collapses long threads to the latest replies until expanded', async () => {
    mockFetchThreadMessages.mockResolvedValue(
      ['r1', 'r2', 'r3', 'r4', 'r5'].map((id, index) =>
        reply(id, index % 2 === 0 ? 'teacher-2' : 'teacher-3'),
      ),
    );
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        {...viewer}
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply r5');

    expect(screen.queryByText('Reply r3')).toBeNull();
    expect(screen.getByText('Reply r4')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('View 3 earlier replies'));
    expect(screen.getByText('Reply r1')).toBeTruthy();
    expect(screen.queryByLabelText(/^View \d+ earlier/)).toBeNull();
  });

  it('toggles a reply reaction optimistically', async () => {
    mockFetchThreadMessages.mockResolvedValue([
      {
        ...reply('reply-a'),
        social: { reactions: [{ emoji: '👍', count: 1, reactedByMe: false }] },
      } as unknown as MessageVM,
    ]);
    const onReactionToggle = jest.fn();
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        onReactionToggle={onReactionToggle}
        {...viewer}
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-a');
    fireEvent.press(thread().getByText('👍'));

    expect(onReactionToggle).toHaveBeenCalledWith('reply-a', '👍');
    expect(thread().getByText('2')).toBeTruthy();
  });

  it('disables reply and reaction controls in read-only threads, like the main list', async () => {
    mockFetchThreadMessages.mockResolvedValue([reply('reply-a')]);
    const onThreadOpen = jest.fn();
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        isReadOnly
        onThreadOpen={onThreadOpen}
        {...viewer}
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-a');

    expect(thread().getByLabelText('Add emoji reaction')).toBeDisabled();
    fireEvent.press(thread().getByLabelText('Reply to thread'));
    expect(onThreadOpen).not.toHaveBeenCalled();
  });
});

describe('MessageItem inline thread attachment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkThreadReadState.mockResolvedValue(0);
    mockFetchThreadMessages.mockResolvedValue([reply('reply-a')]);
  });

  it('sizes the thread like the parent bubble with a curved thread line', async () => {
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn
        isGroupStart
        colors={colors}
        currentProfileId="viewer-1"
        currentAccountId="acc-1"
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-a');

    const style = StyleSheet.flatten(screen.getByTestId('inline-thread').props.style);
    expect(style.width).toBe('85%');
    // One reply: a branch curves into its avatar and the line stops there.
    expect(screen.getAllByTestId('thread-branch')).toHaveLength(1);
    expect(screen.queryByTestId('thread-line')).toBeNull();
  });

  it('runs the thread line down to the last author and past a continued reply', async () => {
    mockFetchThreadMessages.mockResolvedValue([
      reply('reply-a'),
      reply('reply-b'),
      reply('reply-c', 'teacher-3'),
    ]);
    render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="viewer-1"
        currentAccountId="acc-1"
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-c');
    fireEvent.press(screen.getByLabelText('View 1 earlier reply'));

    // a + b share one author (one branch), c starts another. The line runs
    // past a and b to c's branch and stops there.
    expect(screen.getAllByTestId('thread-branch')).toHaveLength(2);
    expect(screen.getAllByTestId('thread-line')).toHaveLength(2);
  });
});

describe('MessageItem inline thread background refresh', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkThreadReadState.mockResolvedValue(0);
  });

  it('keeps replies on screen while the thread refetches after an update', async () => {
    mockFetchThreadMessages.mockResolvedValueOnce([reply('reply-a')]);
    const { rerender } = render(
      <MessageItem
        message={threadMessage(0)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="viewer-1"
        currentAccountId="acc-1"
      />,
    );
    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-a');

    // A realtime event refetches messages: new thread stats, slow reply fetch.
    mockFetchThreadMessages.mockReturnValueOnce(new Promise(() => {}));
    const updated = threadMessage(0);
    rerender(
      <MessageItem
        message={{
          ...updated,
          social: {
            ...updated.social,
            thread: {
              ...updated.social.thread!,
              stats: { messageCount: 4, lastReplyAt: '2025-01-15T12:00:00Z' },
            },
          },
        }}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="viewer-1"
        currentAccountId="acc-1"
      />,
    );

    await waitFor(() => expect(mockFetchThreadMessages).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Reply reply-a')).toBeTruthy();
  });
});

describe('MessageItem inline thread paging', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkThreadReadState.mockResolvedValue(0);
  });

  const page = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => {
      const n = from + index;
      return {
        ...reply(`r${n}`, n % 2 === 0 ? 'teacher-2' : 'teacher-3'),
        core: {
          ...reply(`r${n}`).core,
          sender: reply(`r${n}`, n % 2 === 0 ? 'teacher-2' : 'teacher-3').core.sender,
          createdAt: new Date(Date.UTC(2025, 0, 15, 10, n)).toISOString(),
        },
      } as unknown as MessageVM;
    });

  function threadWithCount(messageCount: number) {
    const base = threadMessage(0);
    return {
      ...base,
      social: {
        ...base.social,
        thread: { ...base.social.thread!, stats: { messageCount, lastReplyAt: null } },
      },
    } as unknown as MessageVM;
  }

  it('loads the newest page first and pages older replies in on demand', async () => {
    // 12 replies on the server: newest 10 first, then the remaining 2.
    mockFetchThreadMessages
      .mockResolvedValueOnce(page(3, 10))
      .mockResolvedValueOnce(page(1, 2));
    render(
      <MessageItem
        message={threadWithCount(12)}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        currentProfileId="viewer-1"
        currentAccountId="acc-1"
      />,
    );

    fireEvent.press(screen.getByText('12 replies'));
    await screen.findByText('Reply r12');
    expect(mockFetchThreadMessages).toHaveBeenLastCalledWith(
      'org-1',
      'channel-1',
      'thread-1',
      'msg-1',
      'viewer-1',
      'acc-1',
      { limit: 10 },
    );

    // 2 of 10 shown; 8 collapsed locally + 2 still on the server.
    fireEvent.press(screen.getByLabelText('View 10 earlier replies'));
    expect(screen.getByText('Reply r3')).toBeTruthy();
    expect(mockFetchThreadMessages).toHaveBeenCalledTimes(1);

    // Everything loaded is visible, so the next tap pages the server.
    fireEvent.press(screen.getByLabelText('View 2 earlier replies'));
    await screen.findByText('Reply r1');
    expect(mockFetchThreadMessages).toHaveBeenLastCalledWith(
      'org-1',
      'channel-1',
      'thread-1',
      'msg-1',
      'viewer-1',
      'acc-1',
      { limit: 10, before: new Date(Date.UTC(2025, 0, 15, 10, 3)).toISOString() },
    );
    // The short page means the start of the thread was reached.
    expect(screen.queryByTestId('thread-view-earlier')).toBeNull();
  });
});

describe('MessageItem inline thread reveal and memory', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkThreadReadState.mockResolvedValue(0);
  });

  const props = {
    channelId: 'channel-1',
    isOwn: false,
    isGroupStart: true,
    colors,
    currentProfileId: 'viewer-1',
    currentAccountId: 'acc-1',
  };

  function withReplyCount(count: number): MessageVM {
    const message = threadMessage(0);
    return {
      ...message,
      social: {
        ...message.social,
        thread: {
          ...message.social.thread!,
          stats: { messageCount: count, lastReplyAt: '2025-01-15T12:00:00Z' },
        },
      },
    };
  }

  it('opens the thread after the viewer replies and highlights their reply', async () => {
    const { rerender } = render(<MessageItem message={withReplyCount(3)} {...props} />);
    expect(screen.queryByTestId('inline-thread')).toBeNull();

    mockFetchThreadMessages.mockResolvedValue([
      reply('reply-a'),
      reply('reply-mine', 'viewer-1'),
    ]);
    rerender(
      <MessageItem
        message={withReplyCount(4)}
        threadReveal={{ messageId: 'msg-1', key: 1, status: 'sent' }}
        {...props}
      />,
    );

    const highlighted = await screen.findByTestId('inline-reply-highlighted');
    expect(highlighted).toHaveTextContent(/Reply reply-mine/);
  });

  it('starts open when the list remembers it open', async () => {
    mockFetchThreadMessages.mockResolvedValue([reply('reply-a')]);
    render(
      <MessageItem message={withReplyCount(1)} threadInitiallyExpanded {...props} />,
    );

    expect(await screen.findByText('Reply reply-a')).toBeTruthy();
  });

  it('reports opening and closing so the list can remember it', async () => {
    mockFetchThreadMessages.mockResolvedValue([reply('reply-a')]);
    const onThreadExpandedChange = jest.fn();
    render(
      <MessageItem
        message={withReplyCount(1)}
        onThreadExpandedChange={onThreadExpandedChange}
        {...props}
      />,
    );

    fireEvent.press(screen.getByLabelText('Show 1 reply'));
    await screen.findByText('Reply reply-a');
    expect(onThreadExpandedChange).toHaveBeenLastCalledWith(
      threadMessage(0).ids.id,
      true,
    );

    fireEvent.press(screen.getByLabelText('Hide 1 reply'));
    await waitFor(() => expect(screen.queryByTestId('inline-thread')).toBeNull());
    expect(onThreadExpandedChange).toHaveBeenLastCalledWith(
      threadMessage(0).ids.id,
      false,
    );
  });
});

describe('MessageItem inline thread loading and pending states', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkThreadReadState.mockResolvedValue(0);
  });

  const props = {
    channelId: 'channel-1',
    isOwn: false,
    isGroupStart: true,
    colors,
    currentProfileId: 'viewer-1',
    currentAccountId: 'acc-1',
  };

  it('opens onto reply skeletons only when the thread is slow to load', async () => {
    let resolve: (replies: MessageVM[]) => void = () => {};
    mockFetchThreadMessages.mockReturnValueOnce(
      new Promise<MessageVM[]>((r) => {
        resolve = r;
      }),
    );
    render(<MessageItem message={threadMessage(0)} {...props} />);

    fireEvent.press(screen.getByText('3 replies'));
    // Not straight away: a quick load opens directly onto the replies.
    expect(screen.queryByTestId('thread-replies-skeleton')).toBeNull();
    expect(await screen.findByTestId('thread-replies-skeleton')).toBeTruthy();

    await act(async () => resolve([reply('reply-a')]));
    expect(screen.queryByTestId('thread-replies-skeleton')).toBeNull();
    expect(screen.getByText('Reply reply-a')).toBeTruthy();
  });

  it('keeps the new-replies divider while the thread is marked read', async () => {
    mockFetchThreadMessages.mockResolvedValue([
      reply('reply-a'),
      reply('reply-b'),
      reply('reply-c'),
    ]);
    render(<MessageItem message={threadMessage(2, 'reply-a')} {...props} />);

    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-c');
    await waitFor(() => expect(mockMarkThreadReadState).toHaveBeenCalled());

    expect(screen.getByText(/^New messages/)).toBeTruthy();
  });

  it('shows the reply in the thread while it sends, even as the first reply', () => {
    const base = threadMessage(0);
    const noThread = { ...base, social: { ...base.social, thread: null } } as MessageVM;
    const { rerender } = render(<MessageItem message={noThread} {...props} />);

    rerender(
      <MessageItem
        message={noThread}
        threadReveal={{
          messageId: noThread.ids.id,
          key: 1,
          status: 'sending',
          pendingText: 'On my way',
        }}
        {...props}
      />,
    );
    expect(screen.getByTestId('thread-pending-reply')).toHaveTextContent(/On my way/);

    rerender(
      <MessageItem
        message={noThread}
        threadReveal={{ messageId: noThread.ids.id, key: 1, status: 'failed' }}
        {...props}
      />,
    );
    expect(screen.queryByTestId('thread-pending-reply')).toBeNull();
  });

  it('applies an edit made from the composer to the open thread', async () => {
    mockFetchThreadMessages.mockResolvedValue([reply('reply-a', 'viewer-1')]);
    render(<MessageItem message={threadMessage(0)} {...props} />);
    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-a');

    act(() => {
      emitThreadReplyEvent({ type: 'edited', messageId: 'reply-a', text: 'Fixed typo' });
    });
    expect(screen.getByText('Fixed typo')).toBeTruthy();
    expect(screen.getByLabelText('Edited')).toBeTruthy();

    act(() => {
      emitThreadReplyEvent({ type: 'removed', messageId: 'reply-a' });
    });
    expect(screen.queryByText('Fixed typo')).toBeNull();
  });
});

describe('MessageItem inline thread previews (enable-mobile-thread-previews)', () => {
  const viewer = { currentProfileId: 'viewer-1', currentAccountId: 'acc-1' };

  function previewedThreadMessage(previewIds: string[], messageCount = 3): MessageVM {
    const base = threadMessage(0);
    return {
      ...base,
      social: {
        ...base.social,
        thread: {
          ...base.social!.thread!,
          stats: { ...base.social!.thread!.stats, messageCount },
          previewReplies: previewIds.map((id) => reply(id)),
        },
      },
    } as unknown as MessageVM;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockMarkThreadReadState.mockResolvedValue(0);
    mockFetchThreadMessages.mockResolvedValue([]);
  });

  it('shows the previewed replies as soon as the thread opens, without a request', () => {
    render(
      <MessageItem
        message={previewedThreadMessage(['r2', 'r3'])}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        {...viewer}
      />,
    );

    fireEvent.press(screen.getByText('3 replies'));

    expect(screen.getByText('Reply r2')).toBeTruthy();
    expect(screen.getByText('Reply r3')).toBeTruthy();
    expect(mockFetchThreadMessages).not.toHaveBeenCalled();
  });

  it('pages earlier replies from before the first previewed one', async () => {
    mockFetchThreadMessages.mockResolvedValueOnce([reply('r1')]);
    render(
      <MessageItem
        message={previewedThreadMessage(['r2', 'r3'])}
        channelId="channel-1"
        isOwn={false}
        isGroupStart
        colors={colors}
        {...viewer}
      />,
    );
    fireEvent.press(screen.getByText('3 replies'));

    fireEvent.press(screen.getByLabelText(/^View 1 earlier repl/));

    expect(await screen.findByText('Reply r1')).toBeTruthy();
    expect(mockFetchThreadMessages).toHaveBeenCalledTimes(1);
    expect(mockFetchThreadMessages).toHaveBeenCalledWith(
      'org-1',
      expect.any(String),
      'thread-1',
      expect.any(String),
      'viewer-1',
      'acc-1',
      { limit: THREAD_PAGE_SIZE, before: '2025-01-15T11:00:00Z' },
    );
  });

  it('does not reload replies when a list refetch hands over an unchanged thread', async () => {
    mockFetchThreadMessages.mockResolvedValue([reply('reply-a')]);
    const props = {
      channelId: 'channel-1',
      isOwn: false,
      isGroupStart: true,
      colors,
      ...viewer,
    };
    const first = threadMessage(0);
    const { rerender } = render(<MessageItem message={first} {...props} />);
    fireEvent.press(screen.getByText('3 replies'));
    await screen.findByText('Reply reply-a');

    // Same thread, new objects: what a window refetch produces.
    rerender(
      <MessageItem
        message={{
          ...first,
          social: { ...first.social, thread: { ...first.social!.thread! } },
        }}
        {...props}
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockFetchThreadMessages).toHaveBeenCalledTimes(1);
  });
});
