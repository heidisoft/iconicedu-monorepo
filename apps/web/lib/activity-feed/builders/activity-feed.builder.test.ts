import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildActivityFeedForProfile,
  buildActivityFeedUnreadCountForProfile,
} from '@iconicedu/web/lib/activity-feed/builders/activity-feed.builder';

const get = vi.fn();

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get: (...args: unknown[]) => get(...args) }),
}));

const feed = {
  activeTab: 'all',
  tabs: [{ key: 'all', label: 'All', badgeCount: 2 }],
  sections: [],
  nextCursor: null,
  unreadCount: 2,
};

describe('activity feed builder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    get.mockResolvedValue(feed);
  });

  it('loads the profile feed from apps/api without caching', async () => {
    await expect(
      buildActivityFeedForProfile({} as never, 'org-1', 'profile-1'),
    ).resolves.toEqual(feed);
    expect(get).toHaveBeenCalledWith(
      '/activity-feed',
      { orgId: 'org-1', profileId: 'profile-1' },
      { cache: 'no-store' },
    );
  });

  it('returns an empty feed without calling the API when there is no profile', async () => {
    const empty = await buildActivityFeedForProfile({} as never, 'org-1', '');
    expect(empty).toMatchObject({ sections: [], unreadCount: 0 });
    expect(get).not.toHaveBeenCalled();
  });

  it('counts unread items from the same feed', async () => {
    await expect(
      buildActivityFeedUnreadCountForProfile({} as never, 'org-1', 'profile-1'),
    ).resolves.toBe(2);
  });
});
