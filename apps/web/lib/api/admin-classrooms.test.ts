import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => ({ get }),
}));

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { getAdminClassroomDetail } from '@iconicedu/web/lib/api/admin-classrooms';

describe('getAdminClassroomDetail', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('reads the classroom and its primary channel from apps/api', async () => {
    const detail = { classroom: { id: 'space-1' }, primaryChannelId: 'channel-1' };
    get.mockResolvedValueOnce(detail);

    await expect(
      getAdminClassroomDetail({} as never, 'org-1', 'space-1'),
    ).resolves.toEqual(detail);
    expect(get).toHaveBeenCalledWith(
      '/admin/learning-spaces/space-1',
      { orgId: 'org-1' },
      { cache: 'no-store' },
    );
  });

  it('says there is no such classroom when apps/api finds none', async () => {
    get.mockRejectedValueOnce(new ApiHttpError(404, 'Not found'));
    await expect(
      getAdminClassroomDetail({} as never, 'org-1', 'space-1'),
    ).resolves.toBeNull();
  });

  it('passes on any other failure', async () => {
    get.mockRejectedValueOnce(new ApiHttpError(403, 'Forbidden'));
    await expect(
      getAdminClassroomDetail({} as never, 'org-1', 'space-1'),
    ).rejects.toThrow('Forbidden');
  });
});
