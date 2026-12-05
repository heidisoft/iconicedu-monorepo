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
    onReplyInThread,
    threadExpanded,
  }: {
    message: MessageVM;
    onOpenThread?: (thread: ThreadVM, message: MessageVM) => void;
    isThreadReply?: boolean;
    feedGroupPosition?: string;
    showActionControls?: boolean;
    inlineThreadContent?: React.ReactNode;
    onReplyInThread?: (thread: ThreadVM, message: MessageVM) => void;
    threadExpanded?: boolean;
  }) =>
    !isThreadReply && message.social.thread ? (
      <>
        <button
          type="button"
          data-testid={`open-thread-${message.ids.id}`}
          data-thread-expanded={String(Boolean(threadExpanded))}
          onClick={() => onOpenThread?.(message.social.thread as ThreadVM, message)}
        >
          Open thread
        </button>
        <button
          type="button"
          data-testid={`reply-in-thread-${message.ids.id}`}
          onClick={() => onReplyInThread?.(message.social.thread as ThreadVM, message)}
        >
          Reply in thread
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
  stats: { messageCount: 4, lastReplyAt: '2026-02-16T10:04:00.000Z' },
  participants: [],
  readState: { threadId: 'thread-1', lastReadMessageId: 'reply-4', unreadCount: 0 },
};

function threadMessages() {
  return [
    createMessage({
      id: 'message-parent',
      senderId: 'profile-parent',
      createdAt: '2026-02-16T10:00:00.000Z',
      thread,
    }),
    ...[1, 2, 3, 4].map((n) =>
      createMessage({
        id: `reply-${n}`,
        senderId: `profile-${n + 1}`,
        createdAt: `2026-02-16T10:0${n}:00.000Z`,
        thread,
        text: `Reply ${n}`,
      }),
    ),
  ];
}

describe('MessageList inline threads', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
  });

  async function renderList(
    props: Partial<React.ComponentProps<typeof MessageList>> = {},
  ) {
    await act(async () => {
      render(
        <MessageList
          messages={threadMessages()}
          onOpenThread={vi.fn()}
          onProfileClick={vi.fn()}
          currentUserId="profile-1"
          {...props}
        />,
      );
    });
    // Threads open by default.
    await act(async () => {});
  }

  it.each([
    ['classic', undefined],
    ['feed', 'feed'],
  ] as const)(
    'opens on the latest two replies with a thread line (%s)',
    async (_name, theme) => {
      await renderList({ messageUiThemeKey: theme });

      expect(screen.queryByText('Reply 2')).not.toBeInTheDocument();
      expect(screen.getByText('Reply 3')).toBeInTheDocument();
      expect(screen.getByText('Reply 4')).toBeInTheDocument();
      // One branch per reply; the line runs past "View earlier" and reply 3,
      // and stops at the last reply's branch.
      expect(screen.getAllByTestId('thread-branch')).toHaveLength(2);
      expect(screen.getAllByTestId('thread-line')).toHaveLength(2);

      fireEvent.click(screen.getByRole('button', { name: 'View 2 earlier replies' }));

      expect(screen.getByText('Reply 1')).toBeInTheDocument();
      expect(screen.getByText('Reply 2')).toBeInTheDocument();
      expect(screen.queryByTestId('thread-view-earlier')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('thread-branch')).toHaveLength(4);
      expect(screen.getAllByTestId('thread-line')).toHaveLength(3);
    },
  );

  it('shows the reply box only after the reader replies or opens the thread', async () => {
    const onReplyInThreadSpy = vi.fn();
    await renderList();
    // Open by default, but no reply box in every thread.
    expect(screen.getByText('Reply 4')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Reply in thread...')).not.toBeInTheDocument();
    expect(onReplyInThreadSpy).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId('reply-in-thread-message-parent'));
    });

    const input = screen.getByPlaceholderText('Reply in thread...');
    expect(input).toBeInTheDocument();
    expect(document.activeElement).toBe(input);
  });

  it('marks the replies pill active while the thread is open, and remembers a close', async () => {
    await renderList();
    expect(screen.getByTestId('open-thread-message-parent')).toHaveAttribute(
      'data-thread-expanded',
      'true',
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-thread-message-parent'));
    });

    expect(screen.getByTestId('open-thread-message-parent')).toHaveAttribute(
      'data-thread-expanded',
      'false',
    );
    expect(screen.queryByText('Reply 4')).not.toBeInTheDocument();
  });
});
