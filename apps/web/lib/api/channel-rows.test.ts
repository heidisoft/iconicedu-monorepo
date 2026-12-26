import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

import {
  getChannelReadStates,
  getChannelRows,
} from '@iconicedu/web/lib/api/channel-rows';

describe('channel rows API client', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('asks for the channels the person can see, with the account’s read states', async () => {
    get.mockResolvedValueOnce({ channels: [] });
    await getChannelRows({} as never, 'org-1', {
      channelId: 'channel-1',
      accountId: 'a-1',
    });
    expect(get).toHaveBeenCalledWith(
      '/channels/rows',
      { orgId: 'org-1', channelId: 'channel-1', dmKey: undefined, accountId: 'a-1' },
      { cache: 'no-store' },
    );
  });

  it('asks for several accounts’ read states in one call', async () => {
    get.mockResolvedValueOnce({ channels: [], threads: [] });
    await getChannelReadStates({} as never, 'org-1', ['a-1', 'a-2']);
    expect(get).toHaveBeenCalledWith(
      '/channels/read-states',
      { orgId: 'org-1', accountIds: 'a-1,a-2' },
      { cache: 'no-store' },
    );
  });

  it('asks nothing for no accounts', async () => {
    await expect(getChannelReadStates({} as never, 'org-1', [])).resolves.toEqual({
      channels: [],
      threads: [],
    });
    expect(get).not.toHaveBeenCalled();
  });
});
