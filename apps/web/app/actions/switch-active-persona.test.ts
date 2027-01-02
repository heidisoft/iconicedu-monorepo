import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  createSupabaseServerClient,
  requireAuthedUser,
  getAccountByAuthUserIdInOrg,
  put,
  revalidatePath,
} = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  requireAuthedUser: vi.fn(),
  getAccountByAuthUserIdInOrg: vi.fn(),
  put: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({ createSupabaseServerClient }));
vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({ requireAuthedUser }));
vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountByAuthUserIdInOrg,
}));
// apps/api checks the profile and role and sets it (ADR-038 phase 4e).
vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ApiHttpError: (
    await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()
  ).ApiHttpError,
  createApiClient: () => ({ put }),
}));
vi.mock('next/cache', () => ({ revalidatePath }));

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { switchActivePersonaAction } from './switch-active-persona';

describe('switchActivePersonaAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createSupabaseServerClient.mockResolvedValue({});
    requireAuthedUser.mockResolvedValue({ id: 'auth-1' });
    getAccountByAuthUserIdInOrg.mockResolvedValue({
      data: { id: 'account-1' },
      error: null,
    });
    put.mockResolvedValue({ success: true, profileId: 'profile-2', kind: 'educator' });
  });

  it('asks apps/api to switch, by profile or by kind', async () => {
    await expect(
      switchActivePersonaAction({
        orgId: 'org-1',
        orgSlug: 'alpha',
        profileId: 'profile-2',
      }),
    ).resolves.toEqual({ success: true, profileId: 'profile-2', kind: 'educator' });
    expect(put).toHaveBeenCalledWith('/accounts/account-1/active-profile', {
      profileId: 'profile-2',
    });
    await switchActivePersonaAction({
      orgId: 'org-1',
      orgSlug: 'alpha',
      kind: 'educator',
    });
    expect(put).toHaveBeenLastCalledWith('/accounts/account-1/active-profile', {
      kind: 'educator',
    });
    expect(revalidatePath).toHaveBeenCalledWith('/alpha');
  });

  it('passes the API’s refusal on in words', async () => {
    put.mockRejectedValue(
      new ApiHttpError(403, 'Profile is not available for this account.'),
    );
    await expect(
      switchActivePersonaAction({ orgId: 'org-1', orgSlug: 'alpha', profileId: 'x' }),
    ).rejects.toThrow('Profile is not available for this account.');
  });
});
