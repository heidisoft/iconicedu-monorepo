import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

import {
  getLearningSpaceByChannel,
  getLearningSpaceRelations,
} from '@iconicedu/web/lib/api/learning-spaces';

describe('learning spaces API client', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('reads the classrooms with their links and people', async () => {
    const relations = { spaces: [], channels: [], participants: [] };
    get.mockResolvedValueOnce(relations);
    await expect(getLearningSpaceRelations({} as never, 'org-1')).resolves.toBe(
      relations,
    );
    expect(get).toHaveBeenCalledWith(
      '/spaces/relations',
      { orgId: 'org-1' },
      { cache: 'no-store' },
    );
  });

  it('reads the classroom a channel belongs to', async () => {
    const found = { space: { id: 'space-1' } };
    get.mockResolvedValueOnce(found);
    await expect(
      getLearningSpaceByChannel({} as never, 'org-1', 'channel-1'),
    ).resolves.toBe(found);
    expect(get).toHaveBeenCalledWith(
      '/spaces/by-channel/channel-1',
      { orgId: 'org-1' },
      { cache: 'no-store' },
    );
  });

  it('is null when apps/api finds no classroom (an empty answer)', async () => {
    get.mockResolvedValueOnce(undefined);
    await expect(
      getLearningSpaceByChannel({} as never, 'org-1', 'channel-1'),
    ).resolves.toBeNull();
  });
});
