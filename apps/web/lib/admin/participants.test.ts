import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ id: 'session' }),
}));
vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => ({ get }),
}));

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { getActiveParticipantProfiles } from '@iconicedu/web/lib/admin/participants';

describe('getActiveParticipantProfiles', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('asks apps/api for the people an admin may add (ADR-038 4f)', async () => {
    const people = [{ ids: { id: 'p-1' }, kind: 'child', guardianNames: ['Maya R.'] }];
    get.mockResolvedValueOnce(people);

    await expect(getActiveParticipantProfiles('org-1')).resolves.toEqual(people);
    expect(get).toHaveBeenCalledWith(
      '/admin/users/org-1/participants',
      {},
      { cache: 'no-store' },
    );
  });

  it('offers nobody to someone who may not pick people', async () => {
    get.mockRejectedValueOnce(new ApiHttpError(403, 'Forbidden'));
    await expect(getActiveParticipantProfiles('org-1')).resolves.toEqual([]);
  });

  it('passes on other failures', async () => {
    get.mockRejectedValueOnce(new ApiHttpError(500, 'boom'));
    await expect(getActiveParticipantProfiles('org-1')).rejects.toThrow('boom');
  });

  it('asks nothing without a workspace', async () => {
    await expect(getActiveParticipantProfiles('')).resolves.toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });
});
