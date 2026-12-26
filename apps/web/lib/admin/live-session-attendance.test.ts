import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, supabase } = vi.hoisted(() => ({
  get: vi.fn(),
  supabase: { from: vi.fn() },
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => supabase),
}));
vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: vi.fn(() => ({ get })),
}));

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { getAdminLiveSessionAttendanceDetail } from './live-session-attendance';

describe('getAdminLiveSessionAttendanceDetail', () => {
  beforeEach(() => {
    get.mockReset();
    supabase.from.mockReset();
  });

  it('reads the session’s attendance from apps/api, never from the tables', async () => {
    const detail = { session: { channelTopic: 'Maths' } };
    get.mockResolvedValueOnce(detail);

    await expect(getAdminLiveSessionAttendanceDetail('org-1', 'session-1')).resolves.toBe(
      detail,
    );
    expect(get).toHaveBeenCalledWith(
      '/live-sessions/session-1/attendance',
      { orgId: 'org-1' },
      { cache: 'no-store' },
    );
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it.each([403, 404])('shows no session when apps/api answers %s', async (status) => {
    get.mockRejectedValueOnce(new ApiHttpError(status, 'No'));
    await expect(
      getAdminLiveSessionAttendanceDetail('org-1', 'session-1'),
    ).resolves.toBeNull();
  });

  it('passes on any other failure', async () => {
    get.mockRejectedValueOnce(new ApiHttpError(500, 'Broken'));
    await expect(
      getAdminLiveSessionAttendanceDetail('org-1', 'session-1'),
    ).rejects.toThrow('Broken');
  });

  it('asks nothing without an org or a session', async () => {
    await expect(
      getAdminLiveSessionAttendanceDetail('', 'session-1'),
    ).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});
