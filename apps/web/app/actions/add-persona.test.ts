import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  createSupabaseServerClient,
  requireAuthedUser,
  getAccountByAuthUserIdInOrg,
  post,
  revalidatePath,
} = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  requireAuthedUser: vi.fn(),
  getAccountByAuthUserIdInOrg: vi.fn(),
  post: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({ createSupabaseServerClient }));
vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({ requireAuthedUser }));
vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountByAuthUserIdInOrg,
}));
// apps/api checks the role and creates the profile (ADR-038 phase 4e).
vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ApiHttpError: (
    await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()
  ).ApiHttpError,
  createApiClient: () => ({ post }),
}));
vi.mock('next/cache', () => ({ revalidatePath }));

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { addPersonaAction } from './add-persona';

describe('addPersonaAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createSupabaseServerClient.mockResolvedValue({});
    requireAuthedUser.mockResolvedValue({ id: 'auth-1' });
    getAccountByAuthUserIdInOrg.mockResolvedValue({
      data: { id: 'account-1' },
      error: null,
    });
    post.mockResolvedValue({ success: true, profileId: 'profile-2', kind: 'educator' });
  });

  it('asks apps/api to add the persona and refreshes the workspace', async () => {
    const result = await addPersonaAction({
      orgId: 'org-1',
      orgSlug: 'alpha',
      kind: 'educator',
    });
    expect(post).toHaveBeenCalledWith('/accounts/account-1/personas', {
      kind: 'educator',
    });
    expect(result).toEqual({ success: true, profileId: 'profile-2', kind: 'educator' });
    expect(revalidatePath).toHaveBeenCalledWith('/alpha');
  });

  it('passes the API’s refusal on in words', async () => {
    post.mockRejectedValue(
      new ApiHttpError(403, 'Required role is not assigned for this persona.'),
    );
    await expect(
      addPersonaAction({ orgId: 'org-1', orgSlug: 'alpha', kind: 'staff' }),
    ).rejects.toThrow('Required role is not assigned for this persona.');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('needs an account in the workspace', async () => {
    getAccountByAuthUserIdInOrg.mockResolvedValue({ data: null, error: null });
    await expect(
      addPersonaAction({ orgId: 'org-1', orgSlug: 'alpha', kind: 'educator' }),
    ).rejects.toThrow('Account not found for organization.');
    expect(post).not.toHaveBeenCalled();
  });
});
