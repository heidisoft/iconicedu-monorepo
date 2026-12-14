import { beforeEach, expect, it, vi } from 'vitest';

const { getSlug, getOrg } = vi.hoisted(() => ({ getSlug: vi.fn(), getOrg: vi.fn() }));
vi.mock('@iconicedu/web/lib/org/request-workspace', () => ({
  getRequestWorkspaceSlug: getSlug,
}));
vi.mock('@iconicedu/web/lib/org/queries/org.query', () => ({ getOrgBySlug: getOrg }));

import { getAccountByAuthUserId } from './accounts.query';

const FIRST = { id: 'account-1', org_id: 'org-1' };
const SECOND = { id: 'account-2', org_id: 'org-2' };

function find(accounts: unknown[] | null, error: unknown = null) {
  const query = {
    from: () => query,
    select: () => query,
    eq: () => query,
    is: () => query,
    order: () => query,
    returns: async () => ({ data: accounts, error }),
  };
  return getAccountByAuthUserId(query as never, 'auth-1');
}

beforeEach(() => {
  getSlug.mockReset().mockResolvedValue('second');
  getOrg.mockReset().mockResolvedValue({ data: { id: 'org-2' }, error: null });
});

it('asks nothing more when the person has one account or none', async () => {
  expect((await find([FIRST])).data).toEqual(FIRST);
  expect((await find([])).data).toBeNull();
  expect(getSlug).not.toHaveBeenCalled();
});

it('uses the account for the workspace the request came from', async () => {
  expect((await find([FIRST, SECOND])).data).toEqual(SECOND);
  expect(getOrg).toHaveBeenCalledWith(expect.anything(), 'second');
});

it('falls back to the first account outside the person’s workspaces', async () => {
  getOrg.mockResolvedValue({ data: { id: 'someone-elses' }, error: null });
  expect((await find([FIRST, SECOND])).data).toEqual(FIRST);
  getSlug.mockResolvedValue(null);
  expect((await find([FIRST, SECOND])).data).toEqual(FIRST);
});

it('reports a failed lookup instead of guessing a workspace', async () => {
  getOrg.mockResolvedValue({ data: null, error: { message: 'offline' } });
  expect(await find([FIRST, SECOND])).toEqual({
    data: null,
    error: { message: 'offline' },
  });
});
