import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { MessageVM } from '@iconicedu/shared-types';
import {
  MESSAGE_PAGE_SIZE,
  MESSAGES_CACHE_TIME_MS,
  THREAD_PREVIEW_SIZE,
  useMessages,
} from './use-messages';

const mockFetchChannelMessages = jest.fn();
const mockFetchMessagesByIds = jest.fn();

jest.mock('@/lib/api/queries', () => ({
  fetchChannelMessages: (...args: unknown[]) => mockFetchChannelMessages(...args),
  fetchMessagesByIds: (...args: unknown[]) => mockFetchMessagesByIds(...args),
  toggleReaction: jest.fn(),
  queryKeys: {
    messages: (channelId: string, profileId = '') => ['messages', channelId, profileId],
  },
}));

type RealtimeHandler = {
  config: { event?: string; table?: string };
  callback: (payload: Record<string, unknown>) => void;
};
const mockRealtimeHandlers: RealtimeHandler[] = [];

jest.mock('@/lib/supabase/client', () => {
  const channel = {
    on: (
      _type: string,
      config: RealtimeHandler['config'],
      callback: RealtimeHandler['callback'],
    ) => {
      mockRealtimeHandlers.push({ config, callback });
      return channel;
    },
    subscribe: () => channel,
    send: jest.fn(),
  };
  return { supabase: { channel: () => channel, removeChannel: jest.fn() } };
});

/** Fires the realtime handler registered for a table and event. */
function emit(table: string, event: string, payload: Record<string, unknown>) {
  const handler = mockRealtimeHandlers.find(
    (item) =>
      item.config.table === table &&
      (item.config.event === event || item.config.event === '*'),
  );
  if (!handler) throw new Error(`No realtime handler for ${table} ${event}`);
  act(() => handler.callback(payload));
}

const message = (id: string, createdAt: string) =>
  ({ ids: { id }, core: { createdAt } }) as unknown as MessageVM;

const newest = [
  message('m3', '2026-12-02T10:00:00.000Z'),
  message('m4', '2026-12-02T11:00:00.000Z'),
];
const older = [
  message('m1', '2026-12-01T08:00:00.000Z'),
  message('m2', '2026-12-01T09:00:00.000Z'),
];

const clients: QueryClient[] = [];

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () => useMessages('channel-1', 'profile-1', 'account-1', 'Me', 'org-1'),
    { wrapper },
  );
  return { client, ...hook };
}

const ids = (messages: MessageVM[] | undefined) => (messages ?? []).map((m) => m.ids.id);

// The hook sets its own cache time, which would keep a timer (and Jest) alive.
afterEach(() => {
  clients.splice(0).forEach((client) => client.clear());
});

beforeEach(() => {
  mockFetchChannelMessages.mockReset();
  mockFetchMessagesByIds.mockReset();
  mockRealtimeHandlers.length = 0;
});

describe('useMessages paging', () => {
  it('opens with the newest page only', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest);
    const { result } = setup();

    await waitFor(() => expect(ids(result.current.data)).toEqual(['m3', 'm4']));
    expect(mockFetchChannelMessages).toHaveBeenCalledWith(
      'org-1',
      'channel-1',
      'profile-1',
      'account-1',
      MESSAGE_PAGE_SIZE,
      undefined,
      THREAD_PREVIEW_SIZE,
    );
  });

  it('keeps a conversation cached well past the default after its screen closes', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest);
    const { client, result, unmount } = setup();
    await waitFor(() => expect(ids(result.current.data)).toEqual(['m3', 'm4']));
    unmount();

    const cached = client
      .getQueryCache()
      .getAll()
      .find((query) => query.queryKey.includes('channel-1'));
    expect(cached?.gcTime).toBe(MESSAGES_CACHE_TIME_MS);
    expect(cached?.state.data).toBeDefined();
  });

  it('loads older messages before the oldest one shown', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest).mockResolvedValueOnce(older);
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));

    let loaded: boolean | undefined;
    await act(async () => {
      loaded = await result.current.loadMore();
    });

    expect(loaded).toBe(true);
    expect(mockFetchChannelMessages).toHaveBeenLastCalledWith(
      'org-1',
      'channel-1',
      'profile-1',
      'account-1',
      MESSAGE_PAGE_SIZE,
      '2026-12-02T10:00:00.000Z',
      THREAD_PREVIEW_SIZE,
    );
    expect(ids(result.current.data)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(result.current.isLoadingOlder).toBe(false);
  });

  it('keeps the older pages when a realtime update refetches', async () => {
    mockFetchChannelMessages
      .mockResolvedValueOnce(newest)
      .mockResolvedValueOnce(older)
      .mockResolvedValueOnce([...older, ...newest]);
    const { client, result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));
    await act(async () => {
      await result.current.loadMore();
    });

    await act(async () => {
      await client.invalidateQueries({
        queryKey: ['messages', 'channel-1', 'profile-1'],
      });
    });

    expect(mockFetchChannelMessages).toHaveBeenLastCalledWith(
      'org-1',
      'channel-1',
      'profile-1',
      'account-1',
      MESSAGE_PAGE_SIZE * 2,
      undefined,
      THREAD_PREVIEW_SIZE,
    );
    expect(ids(result.current.data)).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  it('stops asking once there are no older messages', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest).mockResolvedValueOnce([]);
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(result.current.hasOlderMessages).toBe(true);

    await act(async () => {
      expect(await result.current.loadMore()).toBe(false);
    });
    // The "Load earlier" link gives way to the start-of-conversation note.
    expect(result.current.hasOlderMessages).toBe(false);
    await act(async () => {
      expect(await result.current.loadMore()).toBe(false);
    });

    expect(mockFetchChannelMessages).toHaveBeenCalledTimes(2);
  });
});

const withThread = (
  id: string,
  createdAt: string,
  threadId: string,
  previewReplyIds: string[] = [],
) =>
  ({
    ids: { id },
    core: { createdAt },
    social: {
      thread: {
        ids: { id: threadId },
        stats: { messageCount: previewReplyIds.length, lastReplyAt: createdAt },
        previewReplies: previewReplyIds.map((replyId) => message(replyId, createdAt)),
      },
    },
  }) as unknown as MessageVM;

describe('useMessages with thread previews', () => {
  it("asks for each thread's newest replies with the page", async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest);
    const { result } = setup();

    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(mockFetchChannelMessages).toHaveBeenCalledWith(
      'org-1',
      'channel-1',
      'profile-1',
      'account-1',
      MESSAGE_PAGE_SIZE,
      undefined,
      THREAD_PREVIEW_SIZE,
    );
  });

  it('adds a new message by fetching only that message', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest);
    mockFetchMessagesByIds.mockResolvedValueOnce([
      message('m5', '2026-12-02T12:00:00.000Z'),
    ]);
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));

    emit('messages', 'INSERT', { new: { id: 'm5', thread_parent_id: null } });

    await waitFor(() => expect(ids(result.current.data)).toEqual(['m3', 'm4', 'm5']));
    expect(mockFetchMessagesByIds).toHaveBeenCalledTimes(1);
    expect(mockFetchMessagesByIds).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        channelId: 'channel-1',
        messageIds: ['m5'],
        threadPreview: THREAD_PREVIEW_SIZE,
      }),
    );
    // No whole-window refetch.
    expect(mockFetchChannelMessages).toHaveBeenCalledTimes(1);
  });

  it('refreshes the parent once when a reply and its thread update arrive together', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce([
      withThread('m3', '2026-12-02T10:00:00.000Z', 't3', ['r1']),
      message('m4', '2026-12-02T11:00:00.000Z'),
    ]);
    const refreshedParent = withThread('m3', '2026-12-02T10:00:00.000Z', 't3', [
      'r1',
      'r2',
    ]);
    mockFetchMessagesByIds.mockResolvedValueOnce([refreshedParent]);
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));

    emit('messages', 'INSERT', { new: { id: 'r2', thread_parent_id: 'm3' } });
    emit('threads', 'UPDATE', { new: { parent_message_id: 'm3' } });

    await waitFor(() =>
      expect(
        result.current.data?.[0]?.social?.thread?.previewReplies?.map((r) => r.ids.id),
      ).toEqual(['r1', 'r2']),
    );
    expect(mockFetchMessagesByIds).toHaveBeenCalledTimes(1);
    expect(mockFetchMessagesByIds.mock.calls[0]?.[0]).toMatchObject({
      messageIds: ['m3'],
    });
  });

  it('ignores reactions on messages from other conversations in the org', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest);
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));

    emit('message_reactions', 'INSERT', { new: { message_id: 'elsewhere' } });
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(mockFetchMessagesByIds).not.toHaveBeenCalled();
    expect(mockFetchChannelMessages).toHaveBeenCalledTimes(1);
  });

  it('drops a deleted message without a request', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest);
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));

    emit('messages', 'DELETE', { old: { id: 'm3' } });

    await waitFor(() => expect(ids(result.current.data)).toEqual(['m4']));
    expect(mockFetchMessagesByIds).not.toHaveBeenCalled();
  });

  it('falls back to one window refetch when the by-ids request fails', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest).mockResolvedValueOnce(newest);
    mockFetchMessagesByIds.mockRejectedValueOnce(new Error('404'));
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));

    emit('messages', 'INSERT', { new: { id: 'm5' } });

    await waitFor(() => expect(mockFetchChannelMessages).toHaveBeenCalledTimes(2));
  });
});
