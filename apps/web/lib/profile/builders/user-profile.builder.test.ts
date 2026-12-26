import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post }),
}));

import {
  buildUserProfileById,
  buildUserProfilesByIds,
} from '@iconicedu/web/lib/profile/builders/user-profile.builder';

const view = (id: string) => ({ ids: { id, orgId: 'org-1', accountId: `a-${id}` } });

describe('profile views from apps/api', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('asks once for each distinct profile and keys them by id', async () => {
    post.mockResolvedValue([view('p1'), view('p2')]);
    const profiles = await buildUserProfilesByIds({} as never, 'org-1', [
      'p1',
      'p2',
      'p1',
      '',
    ]);
    expect(post).toHaveBeenCalledWith('/profiles/views', {
      profileIds: ['p1', 'p2'],
      orgId: 'org-1',
    });
    expect([...profiles.keys()]).toEqual(['p1', 'p2']);
  });

  it('returns null for a profile the reader cannot see, and skips the call for none', async () => {
    post.mockResolvedValue([]);
    await expect(buildUserProfileById({} as never, 'p9')).resolves.toBeNull();
    expect(post).toHaveBeenCalledWith('/profiles/views', { profileIds: ['p9'] });
    post.mockClear();
    await expect(buildUserProfilesByIds({} as never, 'org-1', [])).resolves.toEqual(
      new Map(),
    );
    expect(post).not.toHaveBeenCalled();
  });
});
