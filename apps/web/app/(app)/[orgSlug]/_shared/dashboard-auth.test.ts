/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';

const createSupabaseServerClientMock = vi.fn(async () => ({ client: 'supabase' }));
const requireAuthedUserMock = vi.fn(async () => ({
  id: 'auth-user-1',
  email: 'iconicedudev+user@gmail.com',
}));
const enterWorkspaceMock = vi.fn(async (..._args: unknown[]) => ({
  account: { id: 'account-1', org_id: 'org-1' },
  invite: null,
}));
const resolveOrgDashboardPathMock = vi.fn(async () => '/iconic-academy');
const buildOrgBySlugMock = vi.fn(async () => ({ id: 'org-1' }));
const getAccountByIdMock = vi.fn(async () => ({
  data: { id: 'account-1', org_id: 'org-1', auth_user_id: 'auth-user-1' },
}));
const resolveEffectiveProfileForAccountInOrgMock = vi.fn(async () => ({
  effectiveProfile: { id: 'profile-active' },
}));
const getProfileByAccountIdMock = vi.fn(async () => ({ data: { id: 'profile-active' } }));
const buildUserProfileByIdMock = vi.fn(async () => ({ ids: { id: 'profile-active' } }));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: (...args: unknown[]) =>
    createSupabaseServerClientMock(...args),
}));

vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({
  requireAuthedUser: (...args: unknown[]) => requireAuthedUserMock(...args),
}));

// ADR-038 phase 4a: apps/api finds, links or makes the account.
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post: enterWorkspaceMock }),
}));

vi.mock('@iconicedu/web/lib/org/resolve-dashboard-path', () => ({
  resolveOrgDashboardPath: (...args: unknown[]) => resolveOrgDashboardPathMock(...args),
}));

vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: (...args: unknown[]) => buildOrgBySlugMock(...args),
}));

vi.mock('@iconicedu/web/lib/profile/queries/profiles.query', () => ({
  getProfileByAccountId: (...args: unknown[]) => getProfileByAccountIdMock(...args),
}));

vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountById: (...args: unknown[]) => getAccountByIdMock(...args),
}));

vi.mock('@iconicedu/web/lib/family-view/effective-profile', () => ({
  resolveEffectiveProfileForAccountInOrg: (...args: unknown[]) =>
    resolveEffectiveProfileForAccountInOrgMock(...args),
}));

vi.mock('@iconicedu/web/lib/profile/builders/user-profile.builder', () => ({
  buildUserProfileById: (...args: unknown[]) => buildUserProfileByIdMock(...args),
}));

describe('dashboard-auth helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds account context once with dashboard path', async () => {
    const result = await getDashboardAccountContext('iconic-academy');

    expect(requireAuthedUserMock).toHaveBeenCalledTimes(1);
    expect(buildOrgBySlugMock).toHaveBeenCalledWith(
      { client: 'supabase' },
      'iconic-academy',
    );
    expect(enterWorkspaceMock).toHaveBeenCalledTimes(1);
    expect(enterWorkspaceMock).toHaveBeenCalledWith('/accounts/enter', {
      orgId: 'org-1',
    });
    expect(resolveOrgDashboardPathMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      supabase: { client: 'supabase' },
      authUser: { id: 'auth-user-1', email: 'iconicedudev+user@gmail.com' },
      account: { id: 'account-1', org_id: 'org-1' },
      invite: null,
      dashboardPath: '/iconic-academy',
    });
  });

  it('builds profile context from the resolved active account profile', async () => {
    const supabase = { client: 'supabase' } as any;
    const result = await getDashboardProfileContext(supabase, 'account-1');

    expect(getAccountByIdMock).toHaveBeenCalledWith(supabase, 'account-1');
    expect(resolveEffectiveProfileForAccountInOrgMock).toHaveBeenCalledWith(supabase, {
      account: { id: 'account-1', org_id: 'org-1', auth_user_id: 'auth-user-1' },
      authUserId: 'auth-user-1',
    });
    expect(buildUserProfileByIdMock).toHaveBeenCalledWith(supabase, 'profile-active');
    expect(result).toEqual({
      profileResponse: { data: { id: 'profile-active' }, error: null },
      currentUserProfile: { ids: { id: 'profile-active' } },
    });
  });
});
