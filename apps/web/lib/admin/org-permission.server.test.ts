import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }));

vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: vi.fn(() => ({ get: apiGetMock })),
}));

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import {
  AdminPermissionError,
  adminErrorStatus,
  assertOrgPermission,
} from '@iconicedu/web/lib/admin/org-permission.server';

const supabase = {} as Parameters<typeof assertOrgPermission>[0];

function access(permissions: string[]) {
  return { orgId: 'org-1', accountId: 'acc-1', roles: ['staff'], permissions };
}

describe('assertOrgPermission', () => {
  beforeEach(() => {
    apiGetMock.mockReset();
  });

  it('passes when the role holds the permission', async () => {
    apiGetMock.mockResolvedValue(access(['users.view', 'users.invite']));
    await expect(
      assertOrgPermission(supabase, 'org-1', 'users.invite'),
    ).resolves.toBeUndefined();
    expect(apiGetMock).toHaveBeenCalledWith(
      '/org-access/org-1/me',
      {},
      { cache: 'no-store' },
    );
  });

  it('refuses with 403 and names the missing permission', async () => {
    apiGetMock.mockResolvedValue(access(['users.view']));
    const error = await assertOrgPermission(supabase, 'org-1', 'users.remove').catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AdminPermissionError);
    expect(error).toMatchObject({
      status: 403,
      message: 'Remove people permission required',
    });
  });

  it('refuses with 403 when the API says the caller is not in the org', async () => {
    apiGetMock.mockImplementation(async () => {
      throw new ApiHttpError(403, 'Forbidden');
    });
    const error = await assertOrgPermission(supabase, 'org-1', 'channels.create').catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AdminPermissionError);
    expect((error as AdminPermissionError).status).toBe(403);
  });

  it('refuses with 503 rather than guessing when the API cannot answer', async () => {
    apiGetMock.mockImplementation(async () => {
      throw new Error('fetch failed');
    });
    const error = await assertOrgPermission(supabase, 'org-1', 'channels.create').catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AdminPermissionError);
    expect((error as AdminPermissionError).status).toBe(503);
  });
});

describe('adminErrorStatus', () => {
  it('uses the permission error status, else the fallback', () => {
    expect(adminErrorStatus(new AdminPermissionError('no', 403))).toBe(403);
    expect(adminErrorStatus(new ApiHttpError(400, 'A name is required'))).toBe(400);
    expect(adminErrorStatus(new Error('boom'))).toBe(500);
    expect(adminErrorStatus(new Error('boom'), 403)).toBe(403);
  });
});
