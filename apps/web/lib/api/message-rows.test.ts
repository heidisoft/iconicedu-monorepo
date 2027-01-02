import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

import { getMessageRows, getThreadRows } from '@iconicedu/web/lib/api/message-rows';

describe('message rows API client', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({});
  });

  it('asks for a page of a channel’s messages', async () => {
    await getMessageRows({} as never, 'org-1', {
      channelId: 'channel-1',
      limit: 30,
      before: '2026-12-20T10:00:00Z',
      profileId: 'profile-1',
    });
    expect(get).toHaveBeenCalledWith(
      '/messages/rows',
      {
        orgId: 'org-1',
        channelId: 'channel-1',
        limit: '30',
        before: '2026-12-20T10:00:00Z',
        messageIds: undefined,
        threadId: undefined,
        parentMessageId: undefined,
        profileId: 'profile-1',
      },
      { cache: 'no-store' },
    );
  });

  it('asks for messages by id as one list', async () => {
    await getMessageRows({} as never, 'org-1', { messageIds: ['m-1', 'm-2'] });
    expect(get).toHaveBeenCalledWith(
      '/messages/rows',
      expect.objectContaining({ messageIds: 'm-1,m-2' }),
      { cache: 'no-store' },
    );
  });

  it('asks for threads', async () => {
    await getThreadRows({} as never, 'org-1', { threadId: 'thread-1' });
    expect(get).toHaveBeenCalledWith(
      '/messages/thread-rows',
      { orgId: 'org-1', channelId: undefined, threadId: 'thread-1' },
      { cache: 'no-store' },
    );
  });
});
