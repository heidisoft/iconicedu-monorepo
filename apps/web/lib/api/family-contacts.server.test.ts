import { beforeEach, expect, it, vi } from 'vitest';
import { loadFamilyContacts } from './family-contacts.server';

const { flag, get } = vi.hoisted(() => ({ flag: vi.fn(), get: vi.fn() }));
vi.mock('@iconicedu/web/flags', () => ({ enableDedicatedStaff: { run: flag } }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

const load = (kind = 'guardian') =>
  loadFamilyContacts({} as never, 'org', { id: 'p', kind });

beforeEach(() => {
  vi.resetAllMocks();
  flag.mockResolvedValue(true);
  get.mockResolvedValue({ contacts: [{ profileId: 'lee' }] });
});

it('loads a parent’s contacts', async () => {
  expect(await load()).toEqual([{ profileId: 'lee' }]);
});

it('asks for nothing for anyone else, or while the flag is off', async () => {
  expect(await load('staff')).toEqual([]);
  flag.mockResolvedValue(false);
  expect(await load()).toEqual([]);
  expect(get).not.toHaveBeenCalled();
});

it('never breaks the page when they can’t be loaded', async () => {
  get.mockRejectedValue(new Error('down'));
  expect(await load()).toEqual([]);
});
