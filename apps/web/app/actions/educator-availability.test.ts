import { beforeEach, describe, expect, it, vi } from 'vitest';

import { saveEducatorAvailabilityAction } from './educator-availability';

const put = vi.fn();
const supabase = { auth: {} };
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => supabase,
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ put }),
}));

/** ADR-038 phase 3e: a tutor's availability is saved by apps/api. */
describe('saveEducatorAvailabilityAction', () => {
  beforeEach(() => {
    put.mockReset().mockResolvedValue({
      classTypes: ['one_on_one'],
      weeklyCommitment: 4,
      availability: { mon: [{ start: '09:00', end: '12:00' }] },
    });
  });

  it('saves through apps/api and returns what was saved', async () => {
    await expect(
      saveEducatorAvailabilityAction({
        profileId: 'tutor-1',
        orgId: 'org-1',
        classTypes: ['one_on_one'],
        weeklyCommitment: 4,
        availability: { mon: [{ start: '09:00', end: '12:00' }] },
      }),
    ).resolves.toEqual({
      classTypes: ['one_on_one'],
      weeklyCommitment: 4,
      availability: { mon: [{ start: '09:00', end: '12:00' }] },
    });
    expect(put).toHaveBeenCalledWith('/profiles/tutor-1/educator-availability', {
      orgId: 'org-1',
      classTypes: ['one_on_one'],
      weeklyCommitment: 4,
      availability: { mon: [{ start: '09:00', end: '12:00' }] },
    });
  });
});
