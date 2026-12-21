import React from 'react';
import { Alert, StyleSheet } from 'react-native';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import type { MessageVM } from '@iconicedu/shared-types';
import { isMessageEditEligible, MessageActionsSheet } from './message-actions-sheet';

const mockNativeSheet = jest.fn();
jest.mock('@/components/sheets/native-sheet', () => ({
  NativeSheet: (props: {
    visible: boolean;
    fullScreen?: boolean;
    expandable?: boolean;
    children: React.ReactNode;
  }) => {
    mockNativeSheet(props);
    return props.visible ? props.children : null;
  },
}));

const sender = {
  kind: 'educator',
  ids: { id: 'user-1', orgId: 'org-1', accountId: 'acc-1' },
  profile: { displayName: 'John Doe', avatar: { source: 'seed', seed: 'john' } },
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

function noop() {}

describe('MessageActionsSheet', () => {
  it('offers the encouraging quick reactions and reacts with the one tapped', () => {
    const onReact = jest.fn();
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={noop}
        onReact={onReact}
        onThread={noop}
        onDelete={noop}
      />,
    );

    for (const emoji of ['👍', '❤️', '👏', '🌟', '🎉', '✅']) {
      expect(screen.getByText(emoji)).toBeTruthy();
    }
    expect(screen.queryByText('😡')).toBeNull();
    fireEvent.press(screen.getByText('🌟'));
    expect(onReact).toHaveBeenCalledWith('msg-1', '🌟');
  });

  it('does not render a Quote reply row when onQuoteReply is not provided (flag off)', () => {
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
      />,
    );

    expect(screen.queryByText('Quote reply')).toBeNull();
  });

  it('shows Quote reply when onQuoteReply is provided and calls it with the message', () => {
    const onQuoteReply = jest.fn();
    const onClose = jest.fn();
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={onClose}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        onQuoteReply={onQuoteReply}
      />,
    );

    fireEvent.press(screen.getByText('Quote reply'));
    expect(onQuoteReply).toHaveBeenCalledWith(baseMessage);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not render a Mark unread row when onMarkUnread is not provided (flag off)', () => {
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
      />,
    );

    expect(screen.queryByText('Mark unread')).toBeNull();
  });

  it('shows Mark unread when provided and the channel is not already unread', () => {
    const onMarkUnread = jest.fn();
    const onClose = jest.fn();
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={onClose}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        onMarkUnread={onMarkUnread}
        isChannelUnread={false}
      />,
    );

    fireEvent.press(screen.getByText('Mark unread'));
    expect(onMarkUnread).toHaveBeenCalledWith(baseMessage);
    expect(onClose).toHaveBeenCalled();
  });

  it('hides Mark unread for your own message, even when the channel is not already unread', () => {
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        onMarkUnread={jest.fn()}
        isChannelUnread={false}
      />,
    );

    expect(screen.queryByText('Mark unread')).toBeNull();
  });

  it('hides Mark unread when the channel is already showing as unread', () => {
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        onMarkUnread={jest.fn()}
        isChannelUnread={true}
      />,
    );

    expect(screen.queryByText('Mark unread')).toBeNull();
  });

  it('hides Quote reply and Mark unread in read-only mode even when handlers are provided', () => {
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        isReadOnly
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        onQuoteReply={jest.fn()}
        onMarkUnread={jest.fn()}
      />,
    );

    expect(screen.queryByText('Quote reply')).toBeNull();
    expect(screen.queryByText('Mark unread')).toBeNull();
  });
});

function makeTextMessage(overrides: Partial<MessageVM> = {}): MessageVM {
  return {
    ids: { id: 'msg-1', orgId: 'org-1' },
    core: {
      type: 'text',
      sender: {
        kind: 'educator',
        ids: { id: 'user-1', orgId: 'org-1', accountId: 'acc-1' },
        profile: { displayName: 'Jane', avatar: { source: 'seed', seed: 'jane' } },
      },
      createdAt: new Date().toISOString(),
      visibility: { type: 'all' },
    },
    social: { reactions: [] },
    content: { text: 'Hello world' },
    ...overrides,
  } as unknown as MessageVM;
}

describe('isMessageEditEligible', () => {
  it('is eligible for the sender’s own recent text message', () => {
    const message = makeTextMessage();
    expect(isMessageEditEligible(message, true)).toBe(true);
  });

  it('is not eligible for another sender’s message', () => {
    const message = makeTextMessage();
    expect(isMessageEditEligible(message, false)).toBe(false);
  });

  it('is not eligible for a non-text message', () => {
    const message = makeTextMessage({
      core: {
        type: 'file',
        sender: makeTextMessage().core.sender,
        createdAt: new Date().toISOString(),
        visibility: { type: 'all' },
      },
    });
    expect(isMessageEditEligible(message, true)).toBe(false);
  });

  it('is not eligible once the 15-minute edit window has passed', () => {
    const staleMessage = makeTextMessage({
      core: {
        type: 'text',
        sender: makeTextMessage().core.sender,
        createdAt: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
        visibility: { type: 'all' },
      },
    });
    expect(isMessageEditEligible(staleMessage, true)).toBe(false);
  });
});

describe('MessageActionsSheet — Edit row', () => {
  it('does not show Edit for someone else’s message', () => {
    render(
      <MessageActionsSheet
        visible
        message={makeTextMessage()}
        isOwn={false}
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
      />,
    );
    expect(screen.queryByText('Edit message')).toBeNull();
  });

  it('shows Edit for the sender’s own eligible text message when enabled, and calls onEdit', () => {
    const onEdit = jest.fn();
    const onClose = jest.fn();
    const message = makeTextMessage();

    render(
      <MessageActionsSheet
        visible
        message={message}
        isOwn
        onClose={onClose}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        onEdit={onEdit}
      />,
    );

    fireEvent.press(screen.getByText('Edit message'));
    expect(onEdit).toHaveBeenCalledWith(message);
    expect(onClose).toHaveBeenCalled();
  });

  it('hides Edit in read-only mode even for the sender’s own message', () => {
    render(
      <MessageActionsSheet
        visible
        message={makeTextMessage()}
        isOwn
        isReadOnly
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
      />,
    );
    expect(screen.queryByText('Edit message')).toBeNull();
  });
});

it('expands to the picker in place, returns to actions, and reacts to the same message', async () => {
  const onReact = jest.fn();
  const onClose = jest.fn();
  render(
    <MessageActionsSheet
      visible
      message={baseMessage}
      isOwn={false}
      onClose={onClose}
      onReact={onReact}
      onThread={noop}
      onDelete={noop}
    />,
  );
  fireEvent.press(screen.getByLabelText('More reactions'));
  await waitFor(() => expect(screen.getByText('Choose a reaction')).toBeTruthy());
  expect(screen.queryByText('Reply in thread')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByText('Reply in thread')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('More reactions'));
  fireEvent.press(screen.getByLabelText('Education'));
  fireEvent.press(screen.getByText('🎓'));
  expect(onReact).toHaveBeenCalledWith('msg-1', '🎓');
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('resets the picker when reopened for another message', async () => {
  const props = {
    visible: true,
    message: baseMessage,
    isOwn: false,
    onClose: noop,
    onReact: noop,
    onThread: noop,
    onDelete: noop,
  };
  const view = render(<MessageActionsSheet {...props} />);
  fireEvent.press(screen.getByLabelText('More reactions'));
  await waitFor(() => expect(screen.getByText('Choose a reaction')).toBeTruthy());
  view.rerender(<MessageActionsSheet {...props} visible={false} />);
  view.rerender(
    <MessageActionsSheet
      {...props}
      message={{ ...baseMessage, ids: { ...baseMessage.ids, id: 'msg-2' } }}
    />,
  );
  expect(screen.getByText('Reply in thread')).toBeTruthy();
  expect(screen.queryByText('Choose a reaction')).toBeNull();
});

it('swaps in the same compact emoji picker without growing the sheet', () => {
  render(
    <MessageActionsSheet
      visible
      message={baseMessage}
      isOwn={false}
      onClose={noop}
      onReact={noop}
      onThread={noop}
      onDelete={noop}
    />,
  );
  fireEvent.press(screen.getByLabelText('More reactions'));

  expect(screen.getByText('Choose a reaction')).toBeTruthy();
  const grid = StyleSheet.flatten(screen.getByTestId('emoji-picker-grid').props.style);
  expect(grid.height).toBe(260);
  expect(mockNativeSheet).toHaveBeenLastCalledWith(
    expect.not.objectContaining({ fullScreen: true }),
  );
});

describe('MessageActionsSheet — Delete row', () => {
  function renderSheet(props: {
    isOwn: boolean;
    canModerate?: boolean;
    isReadOnly?: boolean;
    canReply?: boolean;
    canReact?: boolean;
  }) {
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        onHide={noop}
        {...props}
      />,
    );
  }

  it('offers Delete on someone else’s message only to people who can moderate', () => {
    renderSheet({ isOwn: false });
    expect(screen.queryByText('Delete message')).toBeNull();
    screen.unmount();
    renderSheet({ isOwn: false, canModerate: true });
    expect(screen.getByText('Delete message')).toBeTruthy();
    // Hiding stays a sender-only action.
    expect(screen.queryByText('Hide message')).toBeNull();
  });

  it('still offers Delete and Hide on your own message', () => {
    renderSheet({ isOwn: true });
    expect(screen.getByText('Delete message')).toBeTruthy();
    expect(screen.getByText('Hide message')).toBeTruthy();
  });

  it('lets moderators delete where they only watch, and nobody else', () => {
    renderSheet({ isOwn: true, isReadOnly: true });
    expect(screen.queryByText('Delete message')).toBeNull();
    screen.unmount();
    renderSheet({ isOwn: false, canModerate: true, isReadOnly: true });
    expect(screen.getByText('Delete message')).toBeTruthy();
    expect(screen.queryByText('Reply in thread')).toBeNull();
  });

  it('hides replies and reactions where the channel has them off', () => {
    renderSheet({ isOwn: false, canReply: false, canReact: false });
    expect(screen.queryByText('Reply in thread')).toBeNull();
    expect(screen.queryByLabelText('More reactions')).toBeNull();
    expect(screen.getByText('Save message')).toBeTruthy();
  });
});

describe('reporting a message', () => {
  const sheet = (props: Partial<React.ComponentProps<typeof MessageActionsSheet>>) =>
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        {...props}
      />,
    );

  it('is offered only where reporting is on, and never for your own message', () => {
    const { unmount } = sheet({});
    expect(screen.queryByText('Report message')).toBeNull();
    unmount();
    sheet({ onReport: jest.fn(), isOwn: true });
    expect(screen.queryByText('Report message')).toBeNull();
  });

  it('sends the reason and note, even from a read-only conversation', async () => {
    const onReport = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();
    sheet({ onReport, onClose, isReadOnly: true });
    fireEvent.press(screen.getByText('Report message'));
    fireEvent.press(screen.getByLabelText('Send report'));
    expect(onReport).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('A child may not be safe'));
    fireEvent.changeText(screen.getByLabelText(/Anything we should know/), ' Worrying ');
    fireEvent.press(screen.getByLabelText('Send report'));
    expect(await screen.findByText(/responsible for safety/)).toBeTruthy();
    expect(onReport).toHaveBeenCalledWith('msg-1', 'child_safety', 'Worrying');
    fireEvent.press(screen.getByLabelText('Done'));
    expect(onClose).toHaveBeenCalled();
  });

  it('says why a report was refused and keeps the form', async () => {
    sheet({ onReport: jest.fn().mockRejectedValue(new Error('Too many today.')) });
    fireEvent.press(screen.getByText('Report message'));
    fireEvent.press(screen.getByLabelText('Spam or advertising'));
    fireEvent.press(screen.getByLabelText('Send report'));
    expect(await screen.findByText('Too many today.')).toBeTruthy();
    expect(screen.getByLabelText('Send report')).toBeTruthy();
  });
});

describe('blocking someone', () => {
  const sheet = (props: Partial<React.ComponentProps<typeof MessageActionsSheet>>) =>
    render(
      <MessageActionsSheet
        visible
        message={baseMessage}
        isOwn={false}
        onClose={noop}
        onReact={noop}
        onThread={noop}
        onDelete={noop}
        {...props}
      />,
    );
  const from = (kind: string) =>
    ({
      ...baseMessage,
      core: { ...baseMessage.core, sender: { ...sender, kind } },
    }) as unknown as MessageVM;

  it('is offered for parents and tutors only, never for yourself', () => {
    for (const props of [
      {},
      { onBlock: jest.fn(), isOwn: true },
      { onBlock: jest.fn(), message: from('staff') },
      { onBlock: jest.fn(), message: from('child') },
    ]) {
      const { unmount } = sheet(props);
      expect(screen.queryByText('Block John Doe')).toBeNull();
      unmount();
    }
  });

  it('asks first, and says why it could not', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const onBlock = jest.fn().mockRejectedValue(new Error('Not possible.'));
    sheet({ onBlock });
    fireEvent.press(screen.getByText('Block John Doe'));
    expect(onBlock).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]![2]!;
    buttons.find(({ text }) => text === 'Block')!.onPress!();
    expect(onBlock).toHaveBeenCalledWith('user-1');
    await waitFor(() =>
      expect(alert).toHaveBeenLastCalledWith('Could not block them', 'Not possible.'),
    );
    alert.mockRestore();
  });
});
