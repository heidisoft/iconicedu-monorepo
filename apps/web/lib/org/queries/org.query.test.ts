import { beforeEach, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createPublicApiClient: () => ({ get }),
}));

import { getDefaultOrg, getOrgById, getOrgBySlug } from './org.query';

const ORG = { id: 'org-1', name: 'Alpha', slug: 'alpha' };

beforeEach(() => {
  get.mockReset().mockResolvedValue(ORG);
});

it('asks the public directory, with the address escaped', async () => {
  expect(await getOrgBySlug({}, 'al pha')).toEqual({ data: ORG, error: null });
  expect(get).toHaveBeenCalledWith('/org-directory/slug/al%20pha');
  await getOrgById({}, 'org-1');
  expect(get).toHaveBeenCalledWith('/org-directory/id/org-1');
  await getDefaultOrg({});
  expect(get).toHaveBeenCalledWith('/org-directory/default');
});

it('reads an unknown workspace as none, and reports a failed lookup', async () => {
  get.mockResolvedValueOnce(undefined);
  expect(await getOrgBySlug({}, 'nope')).toEqual({ data: null, error: null });
  get.mockRejectedValueOnce(new Error('offline'));
  expect(await getOrgBySlug({}, 'alpha')).toEqual({
    data: null,
    error: { message: 'offline' },
  });
});
