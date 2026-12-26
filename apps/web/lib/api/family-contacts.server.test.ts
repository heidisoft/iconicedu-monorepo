import { beforeEach, expect, it, vi } from 'vitest';
import { loadFamilyContacts } from './family-contacts.server';

const { get, getOrgAccess } = vi.hoisted(() => ({ get: vi.fn(), getOrgAccess: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));
vi.mock('@iconicedu/web/lib/admin/org-access.server', () => ({ getOrgAccess }));

const load = (kind = 'guardian') =>
  loadFamilyContacts({} as never, 'org', { id: 'p', kind });

beforeEach(() => {
  vi.resetAllMocks();
  get.mockResolvedValue({ contacts: [{ profileId: 'lee' }] });
  getOrgAccess.mockResolvedValue({ addOns: ['dedicated_staff'] });
});

it('loads a parent’s contacts', async () => {
  expect(await load()).toEqual([{ profileId: 'lee' }]);
});

it('asks for nothing for anyone else', async () => {
  expect(await load('staff')).toEqual([]);
  expect(get).not.toHaveBeenCalled();
});

it('asks for nothing while Dedicated staff & teams is off (ADR-040 §8)', async () => {
  getOrgAccess.mockResolvedValue({ addOns: [] });
  expect(await load()).toEqual([]);
  expect(get).not.toHaveBeenCalled();
});

it('never breaks the page when they can’t be loaded', async () => {
  get.mockRejectedValue(new Error('down'));
  expect(await load()).toEqual([]);
});
