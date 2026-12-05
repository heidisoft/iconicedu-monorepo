/* @vitest-environment jsdom */
import React from 'react';
import { render, act, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { MessageList } from '@iconicedu/ui-web/components/messages/message-list';
import type { MessageVM, ThreadVM } from '@iconicedu/shared-types';

vi.mock('@iconicedu/ui-web/components/messages/message-item', () => ({
  MessageItem: ({
    message,
    onOpenThread,
    isThreadReply,
    feedGroupPosition,
    showActionControls,
    inlineThreadContent,
  }: {
    message: MessageVM;
    onOpenThread?: (thread: ThreadVM, message: MessageVM) => void;
    isThreadReply?: boolean;
    feedGroupPosition?: string;
    showActionControls?: boolean;
    inlineThreadContent?: React.ReactNode;
  }) =>
    !isThreadReply && message.social.thread ? (
      <>
        <button
          type="button"
          data-testid={`open-thread-${message.ids.id}`}
          onClick={() => onOpenThread?.(message.social.thread as ThreadVM, message)}
        >
          Open thread
        </button>
        {inlineThreadContent}
      </>
    ) : (
      <div
        data-testid={`message-item-${message.ids.id}`}
        data-feed-group-position={feedGroupPosition ?? 'none'}
        data-show-action-controls={String(showActionControls)}
      />
    ),
}));

vi.mock('@iconicedu/ui-web/components/messages/empty-state', () => ({
  EmptyMessagesState: () => null,
}));

const baseMessage: MessageVM = {
  ids: { id: 'message-1', orgId: 'org-1' },
  core: {
    type: 'text',
    sender: {
      ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
      kind: 'guardian',
      profile: {
        displayName: 'User 1',
        avatar: { url: null, source: 'seed' },
      },
      prefs: {},
      meta: {},
      ui: { themeKey: null },
      joinedDate: new Date().toISOString(),
    },
    createdAt: new Date().toISOString(),
    visibility: { type: 'all' },
  },
  social: { reactions: [] },
  content: { text: 'Hello' },
};

function createMessage(input: {
  id: string;
  senderId?: string;
  createdAt?: string;
  thread?: ThreadVM;
  text?: string;
}): MessageVM {
  return {
    ...baseMessage,
    ids: { ...baseMessage.ids, id: input.id },
    core: {
      ...baseMessage.core,
      createdAt: input.createdAt ?? baseMessage.core.createdAt,
      sender: {
        ...baseMessage.core.sender,
        ids: { ...baseMessage.core.sender.ids, id: input.senderId ?? 'profile-1' },
      },
    },
    social: {
      ...baseMessage.social,
      thread: input.thread,
    },
    content: { text: input.text ?? 'Hello' },
  } as MessageVM;
}

const thread: ThreadVM = {
  ids: { id: 'thread-1', orgId: 'org-1' },
  parent: { messageId: 'message-parent' },
  stats: { messageCount: 2, lastReplyAt: '2026-02-16T10:02:00.000Z' },
  participants: [],
  readState: { threadId: 'thread-1', lastReadMessageId: 'reply-1', unreadCount: 1 },
};

function threadMessages(readState: ThreadVM['readState'] = thread.readState) {
  const threadWithState = { ...thread, readState };
  return [
    createMessage({
      id: 'message-parent',
      senderId: 'profile-parent',
      createdAt: '2026-02-16T10:00:00.000Z',
      thread: threadWithState,
    }),
    createMessage({
      id: 'reply-1',
      senderId: 'profile-2',
      createdAt: '2026-02-16T10:01:00.000Z',
      thread: threadWithState,
      text: 'Reply one',
    }),
    createMessage({
      id: 'reply-2',
      senderId: 'profile-3',
      createdAt: '2026-02-16T10:02:00.000Z',
      thread: threadWithState,
      text: 'Reply two',
    }),
  ];
}

describe('MessageList thread reply focus (enableThreadReplyFocus)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
  });

  it('opens threads with unread replies and tags only the new reply', async () => {
    const onOpenThread = vi.fn();
    await act(async () => {
      render(
        <MessageList
          messages={threadMessages()}
          onOpenThread={onOpenThread}
          onProfileClick={vi.fn()}
          currentUserId="profile-1"
          enableThreadReplyFocus
        />,
      );
    });

    expect(onOpenThread).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Reply two')).toBeInTheDocument();
    expect(screen.getAllByTestId('inline-reply-new-badge')).toHaveLength(1);
    expect(screen.queryByText(/^New messages/)).not.toBeInTheDocument();
  });

  it('keeps the "New" tag after the thread is marked read while it is open', async () => {
    const { rerender } = render(
      <MessageList
        messages={threadMessages()}
        onOpenThread={vi.fn()}
        onProfileClick={vi.fn()}
        currentUserId="profile-1"
        enableThreadReplyFocus
      />,
    );
    await act(async () => {});

    rerender(
      <MessageList
        messages={threadMessages({
          threadId: 'thread-1',
          lastReadMessageId: 'reply-2',
          unreadCount: 0,
        })}
        onOpenThread={vi.fn()}
        onProfileClick={vi.fn()}
        currentUserId="profile-1"
        enableThreadReplyFocus
      />,
    );

    expect(screen.getAllByTestId('inline-reply-new-badge')).toHaveLength(1);
  });

  it('opens a read thread from a notification link and highlights the reply', async () => {
    await act(async () => {
      render(
        <MessageList
          messages={threadMessages({
            threadId: 'thread-1',
            lastReadMessageId: 'reply-2',
            unreadCount: 0,
          })}
          onOpenThread={vi.fn()}
          onProfileClick={vi.fn()}
          currentUserId="profile-1"
          enableThreadReplyFocus
          focusThreadId="thread-1"
          focusReplyId="reply-1"
        />,
      );
    });

    const highlighted = document.querySelector('[data-highlighted="true"]');
    expect(highlighted?.getAttribute('data-thread-reply-id')).toBe('reply-1');
    expect(highlighted).toHaveTextContent('Reply one');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('opens threads by default with the unread divider and no "New" tags when the flag is off', async () => {
    const onOpenThread = vi.fn();
    await act(async () => {
      render(
        <MessageList
          messages={threadMessages()}
          onOpenThread={onOpenThread}
          onProfileClick={vi.fn()}
          currentUserId="profile-1"
          focusThreadId="thread-1"
        />,
      );
    });

    expect(onOpenThread).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Reply two')).toBeInTheDocument();
    expect(screen.getByText(/^New messages/)).toBeInTheDocument();
    expect(screen.queryByTestId('inline-reply-new-badge')).not.toBeInTheDocument();
  });

  it('stays closed after collapsing until another reply arrives', async () => {
    const onOpenThread = vi.fn();
    await act(async () => {
      render(
        <MessageList
          messages={threadMessages()}
          onOpenThread={onOpenThread}
          onProfileClick={vi.fn()}
          currentUserId="profile-1"
          enableThreadReplyFocus
        />,
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-thread-message-parent'));
    });

    expect(screen.queryByText('Reply two')).not.toBeInTheDocument();
    expect(onOpenThread).toHaveBeenCalledTimes(1);
  });
});
