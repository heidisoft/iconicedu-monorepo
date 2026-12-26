import { beforeEach, expect, it, vi } from 'vitest';

const { getSlug, get } = vi.hoisted(() => ({ getSlug: vi.fn(), get: vi.fn() }));
vi.mock('@iconicedu/web/lib/org/request-workspace', () => ({
  getRequestWorkspaceSlug: getSlug,
}));
// The person's accounts come from apps/api (`GET /accounts/mine`, ADR-038 phase 4d).
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

import {
  getAccountByAuthUserId,
  getAccountByAuthUserIdInOrg,
  getAccountsByAuthUserId,
} from './accounts.query';

const FIRST = { id: 'account-1', org_id: 'org-1' };
const SECOND = { id: 'account-2', org_id: 'org-2' };
const mine = (...accounts: Array<{ id: string; org_id: string }>) =>
  accounts.map((account) => ({
    account,
    org: {
      id: account.org_id,
      name: account.org_id,
      slug: account.org_id.replace('org-', 'slug-'),
    },
    roles: [],
  }));

beforeEach(() => {
  getSlug.mockReset().mockResolvedValue('slug-2');
  get.mockReset().mockResolvedValue(mine(FIRST, SECOND));
});

it('asks nothing more when the person has one account or none', async () => {
  get.mockResolvedValueOnce(mine(FIRST));
  expect((await getAccountByAuthUserId({} as never, 'auth-1')).data).toEqual(FIRST);
  get.mockResolvedValueOnce([]);
  expect((await getAccountByAuthUserId({} as never, 'auth-1')).data).toBeNull();
  expect(getSlug).not.toHaveBeenCalled();
  expect(get).toHaveBeenCalledWith('/accounts/mine');
});

it('uses the account for the workspace the request came from', async () => {
  expect((await getAccountByAuthUserId({} as never, 'auth-1')).data).toEqual(SECOND);
});

it('falls back to the first account outside the person’s workspaces', async () => {
  getSlug.mockResolvedValue('someone-elses');
  expect((await getAccountByAuthUserId({} as never, 'auth-1')).data).toEqual(FIRST);
  getSlug.mockResolvedValue(null);
  expect((await getAccountByAuthUserId({} as never, 'auth-1')).data).toEqual(FIRST);
});

it('finds the account in one workspace, and lists them all', async () => {
  expect(
    (await getAccountByAuthUserIdInOrg({} as never, 'auth-1', 'org-2')).data,
  ).toEqual(SECOND);
  expect(
    (await getAccountByAuthUserIdInOrg({} as never, 'auth-1', 'org-9')).data,
  ).toBeNull();
  expect((await getAccountsByAuthUserId({} as never, 'auth-1')).data).toEqual([
    FIRST,
    SECOND,
  ]);
});

it('reports a failed lookup instead of guessing a workspace', async () => {
  get.mockRejectedValue(new Error('offline'));
  expect(await getAccountByAuthUserId({} as never, 'auth-1')).toEqual({
    data: null,
    error: { message: 'offline' },
  });
});
