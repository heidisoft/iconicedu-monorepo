import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ id: 'session' }),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

import { getAdminFamilyRows } from '@iconicedu/web/lib/admin/families';

describe('getAdminFamilyRows', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('reads the families the person may view from apps/api (ADR-038 4f)', async () => {
    const rows = [{ familyId: 'family-1', displayName: 'Ray family' }];
    get.mockResolvedValueOnce(rows);

    await expect(getAdminFamilyRows('org-1')).resolves.toEqual(rows);
    expect(get).toHaveBeenCalledWith(
      '/admin/users/org-1/families',
      {},
      { cache: 'no-store' },
    );
  });

  it('asks nothing without a workspace', async () => {
    await expect(getAdminFamilyRows('')).resolves.toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });
});
