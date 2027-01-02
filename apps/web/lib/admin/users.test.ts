import { beforeEach, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({}),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

import { getAdminUserRowsPaginated } from '@iconicedu/web/lib/admin/users';

beforeEach(() => get.mockReset());

it('asks apps/api for one page of the directory, with its filters', async () => {
  get.mockResolvedValue({ rows: [{ id: 'account-1' }], total: 1, pageCount: 1 });
  await expect(
    getAdminUserRowsPaginated(
      { ok: true, orgId: 'org-1', actorProfileId: 'actor-1' },
      { page: 2, pageSize: 25, role: 'guardian', status: 'active', search: 'Ana' },
    ),
  ).resolves.toEqual({ rows: [{ id: 'account-1' }], total: 1, pageCount: 1 });
  expect(get).toHaveBeenCalledWith(
    '/admin/users/org-1/directory',
    {
      page: '2',
      pageSize: '25',
      search: 'Ana',
      status: 'active',
      role: 'guardian',
      sortBy: 'recently_active',
    },
    { cache: 'no-store' },
  );
});

it('asks for nothing without an organization', async () => {
  await expect(
    getAdminUserRowsPaginated(
      { ok: true, orgId: '', actorProfileId: 'a' },
      {
        page: 1,
        pageSize: 25,
      },
    ),
  ).resolves.toEqual({ rows: [], total: 0, pageCount: 1 });
  expect(get).not.toHaveBeenCalled();
});
