import { beforeEach, expect, it, vi } from 'vitest';

const { getMyAccounts } = vi.hoisted(() => ({ getMyAccounts: vi.fn() }));
vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({ getMyAccounts }));

import { getUserRoles } from './roles.query';

const role = {
  id: 'r1',
  org_id: 'org-1',
  role_key: 'admin',
  assigned_by: null,
  assigned_at: 'x',
};

beforeEach(() => {
  getMyAccounts.mockReset().mockResolvedValue({
    data: [{ account: { id: 'a1', org_id: 'org-1' }, org: null, roles: [role] }],
    error: null,
  });
});

it('returns the roles of the person’s own account in that workspace', async () => {
  expect(await getUserRoles({} as never, 'a1', 'org-1')).toEqual({
    data: [role],
    error: null,
  });
});

it('has no roles for an account that is not theirs', async () => {
  expect((await getUserRoles({} as never, 'someone', 'org-1')).data).toEqual([]);
  expect((await getUserRoles({} as never, 'a1', 'org-2')).data).toEqual([]);
});

it('passes a failed lookup on', async () => {
  getMyAccounts.mockResolvedValue({ data: null, error: { message: 'offline' } });
  expect(await getUserRoles({} as never, 'a1', 'org-1')).toEqual({
    data: null,
    error: { message: 'offline' },
  });
});
