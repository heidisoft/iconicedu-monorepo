import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { FlatList } from 'react-native';
import { MessageList } from '@/components/messages/message-list';
import type { MessageVM } from '@iconicedu/shared-types';

const mockInvalidateQueries = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: (...args: unknown[]) => mockInvalidateQueries(...args),
    setQueryData: jest.fn(),
  }),
}));

jest.mock('@/lib/api/queries', () => ({
  fetchThreadMessages: jest.fn(),
  markThreadReadState: jest.fn(),
  queryKeys: {
    messages: (channelId: string, profileId = '') => ['messages', channelId, profileId],
  },
}));

function makeSender(id: string, name = 'Sender') {
  return {
    kind: 'educator',
    ids: { id, orgId: 'org-1', accountId: `acc-${id}` },
    profile: {
      displayName: name,
      avatar: { source: 'seed' as const, seed: id, url: null },
    },
    prefs: {},
    meta: { createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' },
  } as unknown as MessageVM['core']['sender'];
}

function makeMsg(
  id: string,
  text: string,
  createdAt: string,
  senderId = 'u1',
): MessageVM {
  return {
    ids: { id, orgId: 'org-1' },
    core: {
      type: 'text',
      sender: makeSender(senderId, 'Sender'),
      createdAt,
      visibility: { type: 'all' },
    },
    social: { reactions: [] },
    state: {},
    content: { text },
  } as unknown as MessageVM;
}

describe('MessageList stability', () => {
  const base = [
    makeMsg('a', 'First message', '2025-12-17T10:00:00Z', 'other'),
    makeMsg('b', 'Second message', '2025-12-17T10:10:00Z', 'other'),
  ];

  afterEach(() => jest.restoreAllMocks());

  it('shows the chat bubble skeleton on first load, then fades in the messages', () => {
    jest.useFakeTimers();
    const { rerender } = render(
      <MessageList messages={[]} currentProfileId="me" loading contentInsetTop={56} />,
    );
    expect(screen.getByTestId('classic-conversation-skeleton')).toBeTruthy();
    expect(screen.UNSAFE_queryByType(FlatList)).toBeNull();

    try {
      rerender(<MessageList messages={base} currentProfileId="me" />);
      // The list mounts under the skeleton and fades in once it has laid out.
      expect(screen.getByText('First message')).toBeTruthy();
      expect(screen.getByTestId('classic-conversation-skeleton')).toBeTruthy();
      // First the list settles (a state update), then the fade runs to the end.
      act(() => jest.advanceTimersByTime(1000));
      act(() => jest.advanceTimersByTime(1000));
      expect(screen.queryByTestId('classic-conversation-skeleton')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not show the refresh spinner for background refetches', () => {
    render(
      <MessageList
        messages={base}
        currentProfileId="me"
        refreshing
        onRefresh={jest.fn()}
      />,
    );
    expect(screen.UNSAFE_getByType(FlatList).props.refreshing).toBe(false);
  });

  it('shows the refresh spinner after the person pulls to refresh', async () => {
    const onRefresh = jest.fn();
    render(<MessageList messages={base} currentProfileId="me" onRefresh={onRefresh} />);
    const list = screen.UNSAFE_getByType(FlatList);
    await waitFor(() => {
      list.props.onRefresh();
      expect(screen.UNSAFE_getByType(FlatList).props.refreshing).toBe(true);
    });
    expect(onRefresh).toHaveBeenCalled();
  });

  it('does not jump to the bottom for someone else’s message while scrolled up', async () => {
    const scrollSpy = jest.spyOn(FlatList.prototype, 'scrollToOffset');
    const { rerender } = render(<MessageList messages={base} currentProfileId="me" />);
    // Let the initial "jump to latest" scroll from mount run first.
    await new Promise((resolve) => setTimeout(resolve, 50));
    fireEvent.scroll(screen.UNSAFE_getByType(FlatList), {
      nativeEvent: {
        contentOffset: { y: 600 },
        contentSize: { height: 2000, width: 400 },
        layoutMeasurement: { height: 800, width: 400 },
      },
    });
    scrollSpy.mockClear();

    rerender(
      <MessageList
        messages={[
          ...base,
          makeMsg('c', 'From someone else', '2025-12-17T10:11:00Z', 'other'),
        ]}
        currentProfileId="me"
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scrollSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ animated: true }),
    );

    rerender(
      <MessageList
        messages={[
          ...base,
          makeMsg('c', 'From someone else', '2025-12-17T10:11:00Z', 'other'),
          makeMsg('d', 'My own message', '2025-12-17T10:12:00Z', 'me'),
        ]}
        currentProfileId="me"
      />,
    );
    await waitFor(() =>
      expect(scrollSpy).toHaveBeenCalledWith({ offset: 0, animated: true }),
    );
  });

  it('loads older messages only when the reader taps the link, never on scroll', () => {
    const onLoadMore = jest.fn();
    render(<MessageList messages={base} currentProfileId="me" onLoadMore={onLoadMore} />);

    const list = screen.UNSAFE_getByType(FlatList);
    expect(list.props.onEndReached).toBeUndefined();

    fireEvent.press(screen.getByLabelText('Load earlier messages'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('swaps the link for a bubble skeleton while loading, and marks the start once none are left', () => {
    const view = render(
      <MessageList
        messages={base}
        currentProfileId="me"
        onLoadMore={jest.fn()}
        loadingOlder
      />,
    );
    expect(screen.getByTestId('older-messages-skeleton')).toBeTruthy();
    expect(screen.queryByLabelText('Load earlier messages')).toBeNull();

    view.rerender(
      <MessageList
        messages={base}
        currentProfileId="me"
        onLoadMore={jest.fn()}
        hasOlderMessages={false}
      />,
    );
    expect(screen.queryByLabelText('Load earlier messages')).toBeNull();
    expect(screen.getByText('Start of the conversation')).toBeTruthy();
  });

  it('keeps a sending thread reply out of the main list unless it fails', () => {
    const pending = {
      id: 'p1',
      type: 'text' as const,
      attachments: [],
      senderName: 'Me',
      createdAt: '2025-12-17T10:20:00Z',
      caption: 'Thread reply text',
      threadParentId: 'a',
    };
    const { rerender } = render(
      <MessageList messages={base} currentProfileId="me" pendingUploads={[pending]} />,
    );
    expect(screen.queryByText('Thread reply text')).toBeNull();

    rerender(
      <MessageList
        messages={base}
        currentProfileId="me"
        pendingUploads={[{ ...pending, failed: true }]}
      />,
    );
    expect(screen.getByText('Thread reply text')).toBeTruthy();
  });
});
