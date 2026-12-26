/* @vitest-environment jsdom */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

import { MessageManagementMenu } from './message-management-menu';
import { MessagesStateProvider } from './context/messages-state-provider';
import {
  MessageReportProvider,
  type ReportMessageHandler,
} from './message-report-provider';
import {
  CommunityMessageProvider,
  type BlockMemberHandler,
} from './community-message-provider';
import type { ChannelVM, MessageVM } from '@iconicedu/shared-types';

// Radix's DropdownMenu relies on pointer-event/portal behavior jsdom does not
// implement, so — matching this repo's established pattern (see
// components/sidebar/nav-user.test.tsx) — render its content unconditionally
// and turn each item into a plain button.
vi.mock('@iconicedu/ui-web/ui/dropdown-menu', () => {
  const passthrough = ({ children, ...props }: { children?: React.ReactNode }) =>
    React.createElement('div', props, children);
  return {
    DropdownMenu: passthrough,
    DropdownMenuTrigger: ({ children }: { children?: React.ReactNode }) => children,
    DropdownMenuContent: passthrough,
    DropdownMenuSeparator: () => React.createElement('hr'),
    DropdownMenuItem: ({
      children,
      onSelect,
      disabled,
      ...props
    }: {
      children?: React.ReactNode;
      onSelect?: (event: Event) => void;
      disabled?: boolean;
    }) =>
      React.createElement(
        'button',
        {
          ...props,
          type: 'button',
          disabled,
          onClick: () => {
            if (disabled) return;
            onSelect?.({ preventDefault: () => undefined } as unknown as Event);
          },
        },
        children,
      ),
  };
});

const baseMessage: MessageVM = {
  ids: { id: 'message-1', orgId: 'org-1' },
  core: {
    type: 'text',
    sender: {
      ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
      kind: 'guardian',
      profile: { displayName: 'User 1', avatar: { url: null, source: 'seed' } },
      prefs: {},
      meta: {},
      ui: { themeKey: null },
      joinedDate: '2026-02-16T10:00:00.000Z',
    },
    createdAt: '2026-02-16T10:00:00.000Z',
    visibility: { type: 'all' },
  },
  social: { reactions: [] },
  content: { text: 'Hello' },
} as unknown as MessageVM;

describe('MessageManagementMenu pinning', () => {
  it('does not show a pin action when canPinMessages is false (flag off, or non-manager)', () => {
    render(<MessageManagementMenu message={baseMessage} currentUserId="someone-else" />);
    expect(screen.queryByText('Pin message')).not.toBeInTheDocument();
    expect(screen.queryByText('Unpin message')).not.toBeInTheDocument();
  });

  it('shows "Pin message" when canPinMessages is true and the message is not pinned', () => {
    render(
      <MessageManagementMenu
        message={baseMessage}
        currentUserId="someone-else"
        canPinMessages
        isPinned={false}
      />,
    );
    expect(screen.getByText('Pin message')).toBeInTheDocument();
  });

  it('shows "Unpin message" when the message is already pinned', () => {
    render(
      <MessageManagementMenu
        message={baseMessage}
        currentUserId="someone-else"
        canPinMessages
        isPinned
      />,
    );
    expect(screen.getByText('Unpin message')).toBeInTheDocument();
  });

  it('calls onTogglePinned when the pin action is selected', () => {
    const onTogglePinned = vi.fn();
    render(
      <MessageManagementMenu
        message={baseMessage}
        currentUserId="someone-else"
        canPinMessages
        isPinned={false}
        onTogglePinned={onTogglePinned}
      />,
    );
    fireEvent.click(screen.getByText('Pin message'));
    expect(onTogglePinned).toHaveBeenCalledTimes(1);
  });

  it('disables the pin action while isPinning is true, and it does not fire onTogglePinned', () => {
    const onTogglePinned = vi.fn();
    render(
      <MessageManagementMenu
        message={baseMessage}
        currentUserId="someone-else"
        canPinMessages
        isPinned={false}
        isPinning
        onTogglePinned={onTogglePinned}
      />,
    );
    const button = screen.getByRole('button', { name: /pin message/i });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onTogglePinned).not.toHaveBeenCalled();
  });
});

function makeChannel(readStateOverrides: Record<string, unknown> = {}): ChannelVM {
  return {
    ids: { id: 'channel-1', orgId: 'org-1' },
    basics: {
      kind: 'channel',
      topic: 'General',
      visibility: 'private',
      purpose: 'general',
    },
    lifecycle: {
      status: 'active',
      createdBy: 'profile-1',
      createdAt: new Date().toISOString(),
    },
    postingPolicy: { kind: 'members-only' },
    collections: {
      participants: [],
      messages: { items: [] },
      media: { items: [] },
      files: { items: [] },
      readState: { unreadCount: 0, ...readStateOverrides },
    },
  } as unknown as ChannelVM;
}

const message: MessageVM = {
  ids: { id: 'message-1', orgId: 'org-1' },
  core: {
    type: 'text',
    sender: {
      ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
      kind: 'guardian',
      profile: { displayName: 'Taylor Reed', avatar: { url: null, source: 'seed' } },
      prefs: {},
      meta: {},
      ui: { themeKey: null },
      joinedDate: new Date().toISOString(),
    },
    createdAt: new Date().toISOString(),
    visibility: { type: 'all' },
  },
  social: { reactions: [] },
  content: { text: 'Hello there' },
} as unknown as MessageVM;

function renderMenu(options: {
  channel: ChannelVM;
  enableMessageReplyReference?: boolean;
  enableMessageMarkUnread?: boolean;
  currentUserId?: string;
}) {
  return render(
    <MessagesStateProvider
      channel={options.channel}
      enableMessageReplyReference={options.enableMessageReplyReference}
      enableMessageMarkUnread={options.enableMessageMarkUnread}
    >
      <MessageManagementMenu
        message={message}
        currentUserId={options.currentUserId ?? 'profile-2'}
      />
    </MessagesStateProvider>,
  );
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'More actions' }));
  await waitFor(() => {
    expect(screen.getByText('Forward')).toBeInTheDocument();
  });
}

describe('MessageManagementMenu reply and mark-unread actions', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('does not show Reply or Mark unread when both flags are off (flag-off inertness)', async () => {
    const user = userEvent.setup();
    renderMenu({ channel: makeChannel() });
    await openMenu(user);

    expect(screen.queryByText('Reply')).not.toBeInTheDocument();
    expect(screen.queryByText('Mark unread')).not.toBeInTheDocument();
  });

  it('shows Reply when enableMessageReplyReference is on', async () => {
    const user = userEvent.setup();
    renderMenu({ channel: makeChannel(), enableMessageReplyReference: true });
    await openMenu(user);

    expect(screen.getByText('Reply')).toBeInTheDocument();
  });

  it('shows Mark unread when the channel has no unread messages and the flag is on', async () => {
    const user = userEvent.setup();
    renderMenu({
      channel: makeChannel({ unreadCount: 0 }),
      enableMessageMarkUnread: true,
    });
    await openMenu(user);

    expect(screen.getByText('Mark unread')).toBeInTheDocument();
  });

  it('hides Mark unread when the channel already shows unread messages', async () => {
    const user = userEvent.setup();
    renderMenu({
      channel: makeChannel({ unreadCount: 3 }),
      enableMessageMarkUnread: true,
    });
    await openMenu(user);

    expect(screen.queryByText('Mark unread')).not.toBeInTheDocument();
  });

  it('hides Mark unread for your own message, even when the channel is not already unread', async () => {
    const user = userEvent.setup();
    renderMenu({
      channel: makeChannel({ unreadCount: 0 }),
      enableMessageMarkUnread: true,
      currentUserId: 'profile-1', // matches message's sender id
    });
    await openMenu(user);

    expect(screen.queryByText('Mark unread')).not.toBeInTheDocument();
  });

  it('hides Mark unread when the channel is already manually marked unread', async () => {
    const user = userEvent.setup();
    renderMenu({
      channel: makeChannel({ unreadCount: 0, isManuallyUnread: true }),
      enableMessageMarkUnread: true,
    });
    await openMenu(user);

    expect(screen.queryByText('Mark unread')).not.toBeInTheDocument();
  });

  it('posts to the mark-unread proxy route with the channel id when clicked', async () => {
    const user = userEvent.setup();
    renderMenu({
      channel: makeChannel({ unreadCount: 0 }),
      enableMessageMarkUnread: true,
    });
    await openMenu(user);

    await user.click(screen.getByText('Mark unread'));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        '/api/messages/mark-unread',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ channelId: 'channel-1', messageId: 'message-1' }),
        }),
      );
    });
  });
});

function makeMessage(senderId: string): MessageVM {
  return {
    ids: { id: 'message-1', orgId: 'org-1' },
    core: {
      type: 'text',
      createdAt: '2026-01-01T00:00:00.000Z',
      visibility: { type: 'all' },
      sender: { ids: { id: senderId, orgId: 'org-1', accountId: 'account-1' } },
    },
    social: { reactions: [] },
    state: { isSaved: false },
    content: { text: 'hello' },
  } as unknown as MessageVM;
}

describe('MessageManagementMenu edit action', () => {
  it('shows "Edit message" when onEdit is provided for the sender', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();

    render(
      <MessageManagementMenu
        message={makeMessage('profile-1')}
        currentUserId="profile-1"
        onEdit={onEdit}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const editItem = await screen.findByText('Edit message');
    await user.click(editItem);

    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('does not show "Edit message" when onEdit is not provided (ineligible)', async () => {
    const user = userEvent.setup();

    render(
      <MessageManagementMenu
        message={makeMessage('profile-1')}
        currentUserId="profile-1"
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions' }));

    expect(screen.queryByText('Edit message')).not.toBeInTheDocument();
  });

  it('never shows "Edit message" for another user\'s message, even if onEdit is passed', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();

    render(
      <MessageManagementMenu
        message={makeMessage('someone-else')}
        currentUserId="profile-1"
        onEdit={onEdit}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions' }));

    expect(screen.queryByText('Edit message')).not.toBeInTheDocument();
  });
});

describe('MessageManagementMenu reporting', () => {
  const renderMenu = (reportMessage?: ReportMessageHandler, currentUserId = 'someone') =>
    render(
      <MessageReportProvider reportMessage={reportMessage}>
        <MessageManagementMenu
          message={baseMessage}
          currentUserId={currentUserId}
          isReadOnly
        />
      </MessageReportProvider>,
    );

  it('is offered only where reporting is on, and never for your own message', () => {
    const { unmount } = renderMenu();
    expect(screen.queryByText('Report message')).toBeNull();
    unmount();
    renderMenu(vi.fn(), 'profile-1');
    expect(screen.queryByText('Report message')).toBeNull();
  });

  it('sends the reason and note, from a conversation they can only read', async () => {
    const user = userEvent.setup();
    const reportMessage = vi.fn().mockResolvedValue({ error: null });
    renderMenu(reportMessage);
    await user.click(screen.getByText('Report message'));
    const send = screen.getByRole('button', { name: 'Send report' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('radio', { name: /A child may not be safe/ }));
    await user.type(screen.getByLabelText(/Anything we should know/), ' Worrying ');
    await user.click(send);
    expect(reportMessage).toHaveBeenCalledWith({
      orgId: 'org-1',
      messageId: 'message-1',
      reason: 'child_safety',
      note: 'Worrying',
    });
    expect(await screen.findByText(/responsible for safety/)).toBeTruthy();
  });

  it('keeps the form and says why when it is refused', async () => {
    const user = userEvent.setup();
    renderMenu(vi.fn().mockResolvedValue({ error: 'You’ve reported a lot today.' }));
    await user.click(screen.getByText('Report message'));
    await user.click(screen.getByRole('radio', { name: /Spam/ }));
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect((await screen.findByRole('alert')).textContent).toContain('a lot today');
    expect(screen.getByRole('button', { name: 'Send report' })).toBeTruthy();
  });
});

describe('MessageManagementMenu in the community', () => {
  const renderMenu = ({
    message = baseMessage,
    currentUserId = 'someone',
    purpose = 'community',
    blockMember,
    publishHref,
  }: {
    message?: MessageVM;
    currentUserId?: string;
    purpose?: string;
    blockMember?: BlockMemberHandler;
    publishHref?: (message: MessageVM) => string;
  }) =>
    render(
      <MessagesStateProvider
        channel={
          {
            ids: { id: 'channel-1', orgId: 'org-1' },
            basics: { kind: 'channel', purpose },
            collections: { participants: [] },
          } as unknown as ChannelVM
        }
      >
        <CommunityMessageProvider blockMember={blockMember} publishHref={publishHref}>
          <MessageManagementMenu message={message} currentUserId={currentUserId} />
        </CommunityMessageProvider>
      </MessagesStateProvider>,
    );

  it('blocks someone after asking, and says why when it is refused', async () => {
    const user = userEvent.setup();
    const blockMember = vi
      .fn()
      .mockResolvedValueOnce({ error: 'Not possible.' })
      .mockResolvedValueOnce({ error: null });
    renderMenu({ blockMember });
    await user.click(screen.getByText('Block User 1'));
    expect(blockMember).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Block' }));
    expect(await screen.findByText('Not possible.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Block' }));
    expect(blockMember).toHaveBeenLastCalledWith({
      orgId: 'org-1',
      profileId: 'profile-1',
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('never offers to block yourself, staff or a student', () => {
    const blockMember = vi.fn();
    const from = (kind: string) =>
      ({
        ...baseMessage,
        core: { ...baseMessage.core, sender: { ...baseMessage.core.sender, kind } },
      }) as unknown as MessageVM;
    for (const props of [
      { currentUserId: 'profile-1' },
      { message: from('staff') },
      { message: from('child') },
    ]) {
      const { unmount } = renderMenu({ blockMember, ...props });
      expect(screen.queryByText(/^Block/)).toBeNull();
      unmount();
    }
  });

  it('offers a public page only from a community question', () => {
    const publishHref = (message: MessageVM) => `/publish/${message.ids.id}`;
    const { unmount } = renderMenu({ publishHref });
    expect(screen.getByText('Publish as a page').closest('a')).toHaveAttribute(
      'href',
      '/publish/message-1',
    );
    unmount();
    const other = renderMenu({ publishHref, purpose: 'general' });
    expect(screen.queryByText('Publish as a page')).toBeNull();
    other.unmount();
    renderMenu({
      publishHref,
      message: {
        ...baseMessage,
        social: { reactions: [], thread: { parent: { messageId: 'the-question' } } },
      } as unknown as MessageVM,
    });
    expect(screen.queryByText('Publish as a page')).toBeNull();
  });
});
