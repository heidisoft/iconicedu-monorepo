import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { MessageVM } from '@iconicedu/shared-types';
import { MESSAGE_PAGE_SIZE, useMessages } from './use-messages';

const mockFetchChannelMessages = jest.fn();

jest.mock('@/lib/api/queries', () => ({
  fetchChannelMessages: (...args: unknown[]) => mockFetchChannelMessages(...args),
  toggleReaction: jest.fn(),
  queryKeys: {
    messages: (channelId: string, profileId = '') => ['messages', channelId, profileId],
  },
}));

jest.mock('@/lib/supabase/client', () => {
  const channel = {
    on: () => channel,
    subscribe: () => channel,
    send: jest.fn(),
  };
  return { supabase: { channel: () => channel, removeChannel: jest.fn() } };
});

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

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

describe('useMessages paging', () => {
  beforeEach(() => mockFetchChannelMessages.mockReset());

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
    );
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
    );
    expect(ids(result.current.data)).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  it('stops asking once there are no older messages', async () => {
    mockFetchChannelMessages.mockResolvedValueOnce(newest).mockResolvedValueOnce([]);
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toHaveLength(2));

    await act(async () => {
      expect(await result.current.loadMore()).toBe(false);
    });
    await act(async () => {
      expect(await result.current.loadMore()).toBe(false);
    });

    expect(mockFetchChannelMessages).toHaveBeenCalledTimes(2);
  });
});
