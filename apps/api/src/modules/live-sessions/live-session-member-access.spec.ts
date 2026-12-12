import { LiveSessionsService } from './live-sessions.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { loadAndAuthorizeProfile } from '@iconicedu/api/lib/actor/resolve-actor-profile';
import {
  verifyChannelMembership,
  resolveAuthorizedLiveSessionProfileIds,
  getLiveSessionProvider,
} from '@iconicedu/live-sessions-core';
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/actor/resolve-actor-profile', () => ({
  loadAndAuthorizeProfile: jest.fn(),
}));
const mockResolveAccountAccess = jest.fn();
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  resolveAccountAccess: (...args: unknown[]) => mockResolveAccountAccess(...args),
}));
jest.mock('@iconicedu/live-sessions-core', () => ({
  verifyChannelMembership: jest.fn(),
  resolveAuthorizedLiveSessionProfileIds: jest.fn(),
  getLiveSessionProvider: jest.fn(),
}));
describe('legacy meeting access', () => {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn(),
  };
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(createSupabaseServiceClient)
      .mockReturnValue({ from: () => query } as never);
    jest
      .mocked(loadAndAuthorizeProfile)
      .mockResolvedValue({ profile: { id: 'profile', kind: 'child' } } as never);
    jest.mocked(resolveAuthorizedLiveSessionProfileIds).mockResolvedValue(['profile']);
    jest.mocked(verifyChannelMembership).mockResolvedValue(true);
    query.maybeSingle
      .mockReset()
      .mockResolvedValueOnce({
        data: {
          id: 'session',
          org_id: 'org',
          channel_id: 'channel',
          provider: 'zoom',
          share_code: 'aaaabbbbcccc',
          status: 'live',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { topic: 'Class', purpose: 'learning-space', kind: 'channel' },
        error: null,
      })
      .mockResolvedValueOnce({ data: { slug: 'academy' }, error: null });
  });
  it('returns only routing information for Zoom, never credentials that bypass admission', async () => {
    const result = await new LiveSessionsService().memberAccess('access', 'session', {
      orgId: 'org',
      profileId: 'profile',
    });
    expect(result).toEqual({
      provider: 'zoom',
      joinPath: '/live/aaaa-bbbb-cccc',
      returnPath: '/academy/s/channel',
    });
    expect(getLiveSessionProvider).not.toHaveBeenCalled();
    expect(query.eq).toHaveBeenCalledWith('org_id', 'org');
  });
  it('rejects nonmembers before routing', async () => {
    jest.mocked(verifyChannelMembership).mockResolvedValue(false);
    await expect(
      new LiveSessionsService().memberAccess('access', 'session', {
        orgId: 'org',
        profileId: 'profile',
      }),
    ).rejects.toThrow('Classroom access');
    expect(getLiveSessionProvider).not.toHaveBeenCalled();
  });

  describe('hosting in other providers', () => {
    const getJoinAccess = jest.fn(async () => ({ joinUrl: 'https://meet.invalid/room' }));
    function asDaily(kind: string) {
      jest.mocked(loadAndAuthorizeProfile).mockResolvedValue({
        profile: { id: 'profile', kind, display_name: 'Synthetic Person' },
        account: { id: 'account', org_id: 'org' },
      } as never);
      jest.mocked(getLiveSessionProvider).mockReturnValue({ getJoinAccess } as never);
      query.maybeSingle.mockReset();
      query.maybeSingle
        .mockResolvedValueOnce({
          data: {
            id: 'session',
            org_id: 'org',
            channel_id: 'channel',
            provider: 'daily',
            status: 'live',
          },
          error: null,
        })
        .mockResolvedValueOnce({
          data: { topic: 'Class', purpose: 'learning-space', kind: 'channel' },
          error: null,
        })
        .mockResolvedValueOnce({ data: { slug: 'academy' }, error: null });
    }
    const join = () =>
      new LiveSessionsService().memberAccess('access', 'session', {
        orgId: 'org',
        profileId: 'profile',
      });

    it('makes someone who can host live sessions a host', async () => {
      asDaily('staff');
      mockResolveAccountAccess.mockResolvedValue({ permissions: ['sessions.host'] });
      await join();
      expect(mockResolveAccountAccess).toHaveBeenCalledWith(expect.anything(), 'org', {
        id: 'account',
      });
      expect(getJoinAccess).toHaveBeenCalledWith(
        expect.objectContaining({ isHost: true }),
      );
    });

    it('does not make a staff member whose role can’t host a host', async () => {
      asDaily('staff');
      mockResolveAccountAccess.mockResolvedValue({ permissions: ['messages.view'] });
      await join();
      expect(getJoinAccess).toHaveBeenCalledWith(
        expect.objectContaining({ isHost: false }),
      );
    });

    it('keeps tutors hosting without the permission', async () => {
      asDaily('educator');
      await join();
      expect(mockResolveAccountAccess).not.toHaveBeenCalled();
      expect(getJoinAccess).toHaveBeenCalledWith(
        expect.objectContaining({ isHost: true }),
      );
    });
  });
});
