import { beforeEach, expect, it, vi } from 'vitest';
import type { UserProfileVM } from '@iconicedu/shared-types';

import { getChannelDetail } from '@iconicedu/web/lib/admin/channel-detail';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@iconicedu/web/lib/admin/_auth-context', () => ({
  requireAdminAuthContext: async () => ({ supabase: {}, orgId: 'org-1' }),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

beforeEach(() => get.mockReset());

it('matches members to the people the page loaded and keeps the rest', async () => {
  get.mockResolvedValue({
    id: 'chan-1',
    liveSession: { enabled: 'yes' },
    members: [
      { profileId: 'tutor', roleInChannel: 'manager' },
      { profileId: 'gone', roleInChannel: null },
    ],
  });
  const tutor = { ids: { id: 'tutor' } } as UserProfileVM;
  await expect(getChannelDetail('chan-1', [tutor])).resolves.toMatchObject({
    id: 'chan-1',
    liveSession: { enabled: false },
    participants: [tutor],
    managerIds: ['tutor'],
    unlistedMembers: [{ profileId: 'gone', roleInChannel: null }],
  });
  expect(get).toHaveBeenCalledWith('/admin/channels/org-1/chan-1');
});
