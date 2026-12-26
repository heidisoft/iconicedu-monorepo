import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  createSupabaseServiceClientMock,
  getAccountByIdMock,
  getUserRolesMock,
  buildUserProfileByAccountIdMock,
} = vi.hoisted(() => ({
  createSupabaseServiceClientMock: vi.fn(),
  getAccountByIdMock: vi.fn(),
  getUserRolesMock: vi.fn(),
  buildUserProfileByAccountIdMock: vi.fn(),
}));

vi.mock('@iconicedu/web/lib/supabase/service', () => ({
  createSupabaseServiceClient: createSupabaseServiceClientMock,
}));

vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountById: getAccountByIdMock,
}));

vi.mock('@iconicedu/web/lib/profile/queries/roles.query', () => ({
  getUserRoles: (...args: unknown[]) => getUserRolesMock(...args),
}));

vi.mock('@iconicedu/web/lib/profile/builders/user-profile.builder', () => ({
  buildUserProfileByAccountId: (...args: unknown[]) =>
    buildUserProfileByAccountIdMock(...args),
}));

import { getAdminUserProfilePreview } from '@iconicedu/web/lib/admin/user-profile-preview';

const FULL = { view: true, update: true, changeRole: true };
const apiGet = vi.fn();
const api = { get: apiGet } as unknown as Parameters<
  typeof getAdminUserProfilePreview
>[1]['api'];

describe('getAdminUserProfilePreview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiGet.mockResolvedValue(FULL);
  });

  it('reads nothing when apps/api says the reader may not view the person', async () => {
    apiGet.mockResolvedValue({ view: false, update: false, changeRole: false });
    await expect(
      getAdminUserProfilePreview('account-1', { orgId: 'org-1', api }),
    ).resolves.toBeNull();
    apiGet.mockRejectedValue(new Error('403'));
    await expect(
      getAdminUserProfilePreview('account-1', { orgId: 'org-1', api }),
    ).resolves.toBeNull();
    expect(apiGet).toHaveBeenCalledWith(
      '/admin/users/org-1/accounts/account-1/access',
      undefined,
      { cache: 'no-store' },
    );
    expect(createSupabaseServiceClientMock).not.toHaveBeenCalled();
    expect(getAccountByIdMock).not.toHaveBeenCalled();
  });

  it('returns null when account id is blank', async () => {
    await expect(
      getAdminUserProfilePreview('   ', { orgId: 'org-1', api }),
    ).resolves.toBeNull();
    expect(createSupabaseServiceClientMock).not.toHaveBeenCalled();
  });

  it('returns null when the account is missing', async () => {
    const supabase = {};
    createSupabaseServiceClientMock.mockReturnValue(supabase);
    getAccountByIdMock.mockResolvedValue({ data: null });

    await expect(
      getAdminUserProfilePreview('account-1', { orgId: 'org-1', api }),
    ).resolves.toBeNull();
    expect(getAccountByIdMock).toHaveBeenCalledWith(supabase, 'account-1');
  });

  it('builds preview data for an admin-visible account', async () => {
    const supabase = {};
    createSupabaseServiceClientMock.mockReturnValue(supabase);
    getAccountByIdMock.mockResolvedValue({
      data: {
        id: 'account-1',
        org_id: 'org-1',
        email: 'iconicedudev+person@gmail.com',
      },
    });
    getUserRolesMock.mockResolvedValue({
      data: [
        {
          id: 'role-1',
          org_id: 'org-1',
          role_key: 'guardian',
          assigned_by: 'admin-account-1',
          assigned_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    buildUserProfileByAccountIdMock.mockResolvedValue({
      ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
      kind: 'guardian',
      profile: {
        displayName: 'Jamie M',
        firstName: 'Jamie',
        lastName: 'M',
        avatar: { source: 'seed' },
      },
      prefs: {},
      children: {
        items: [
          {
            ids: { id: 'child-profile-1', orgId: 'org-1', accountId: 'child-account-1' },
          },
        ],
      },
      familyInvites: [
        {
          id: 'invite-1',
          familyId: 'family-1',
          acceptedByAccountId: 'accepted-account-1',
          createdByAccountId: 'account-admin-1',
        },
      ],
      meta: {
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    await expect(
      getAdminUserProfilePreview('account-1', { orgId: 'org-1', api }),
    ).resolves.toMatchObject({
      account: { ids: { id: 'account-1', orgId: 'org-1' } },
      profile: { ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' } },
      metadata: {
        accountId: 'account-1',
        accountOrgId: 'org-1',
        profileId: 'profile-1',
        profileOrgId: 'org-1',
        profileAccountId: 'account-1',
        childProfileIds: ['child-profile-1'],
        childAccountIds: ['child-account-1'],
        familyInviteIds: ['invite-1'],
        familyInviteFamilyIds: ['family-1'],
        familyInviteAcceptedByAccountIds: ['accepted-account-1'],
        familyInviteCreatedByAccountIds: ['account-admin-1'],
      },
    });

    expect(getUserRolesMock).toHaveBeenCalledWith(supabase, 'account-1', 'org-1');
    expect(buildUserProfileByAccountIdMock).toHaveBeenCalledWith(supabase, 'account-1', {
      accountEmail: 'iconicedudev+person@gmail.com',
      includeFamilyInvites: true,
      includeNotificationPreferences: false,
    });
  });

  it('returns null when the account belongs to another org', async () => {
    const supabase = {};
    createSupabaseServiceClientMock.mockReturnValue(supabase);
    getAccountByIdMock.mockResolvedValue({
      data: {
        id: 'account-1',
        org_id: 'org-2',
        email: 'iconicedudev+person@gmail.com',
      },
    });

    await expect(
      getAdminUserProfilePreview('account-1', { orgId: 'org-1', api }),
    ).resolves.toBeNull();

    expect(getUserRolesMock).not.toHaveBeenCalled();
    expect(buildUserProfileByAccountIdMock).not.toHaveBeenCalled();
  });
});
