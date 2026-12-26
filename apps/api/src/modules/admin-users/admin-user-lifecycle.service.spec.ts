import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import type { NotificationPreferencesService } from '@iconicedu/api/modules/notification-preferences/notification-preferences.service';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { AdminUserLifecycleService } from './admin-user-lifecycle.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(),
}));

/**
 * Ported from apps/web `admin/users/actions/admin-users.stored.test.ts`
 * (ADR-038 phase 3a): what the tables hold after inviting and deleting people.
 */
let admin: FakeSupabase & { auth?: unknown };
const inviteUserByEmail = jest.fn();
const generateLink = jest.fn();
const signInWithOtp = jest.fn();
const deleteAuthUser = jest.fn();
const seedDefaults = jest.fn();
const service = new AdminUserLifecycleService({
  seedDefaults,
} as unknown as NotificationPreferencesService);

const BASE = 'http://localhost:3000';
const invite = (values: Record<string, unknown>) =>
  service.invite('auth-admin', 'token', 'org-1', { redirectBaseUrl: BASE, ...values });

beforeEach(() => {
  jest.clearAllMocks();
  inviteUserByEmail.mockResolvedValue({ error: null });
  generateLink.mockResolvedValue({
    data: { properties: { action_link: 'http://localhost:3000/auth/callback?token=x' } },
    error: null,
  });
  signInWithOtp.mockResolvedValue({ error: null });
  deleteAuthUser.mockResolvedValue({ data: {}, error: null });
  seedDefaults.mockResolvedValue({ success: true });
  (requireOrgPermission as jest.Mock).mockResolvedValue({
    orgId: 'org-1',
    accountId: 'admin-account',
    permissions: ['users.invite', 'users.remove'],
  });
  (createSupabaseServiceClient as jest.Mock).mockImplementation(() => admin);
});

describe('invite', () => {
  beforeEach(() => {
    admin = Object.assign(
      createFakeSupabase({
        orgs: [{ id: 'org-1', slug: 'academy', deleted_at: null }],
        accounts: [
          {
            id: 'stale',
            org_id: 'org-1',
            email: 'new@example.test',
            auth_user_id: 'auth-stale',
            deleted_at: null,
          },
        ],
        profiles: [],
        user_roles: [],
      }),
      {
        auth: {
          signInWithOtp,
          admin: { inviteUserByEmail, generateLink, deleteUser: deleteAuthUser },
        },
      },
    );
  });

  it('checks the caller may invite people in this organization', async () => {
    (requireOrgPermission as jest.Mock).mockRejectedValueOnce(new Error('Forbidden'));
    await expect(
      invite({ email: 'new@example.test', profileKind: 'guardian' }),
    ).rejects.toThrow('Forbidden');
    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-admin',
      'org-1',
      'users.invite',
    );
    expect(admin.tables.user_roles).toEqual([]);
  });

  it('creates an invited account with its role and profile, and emails the invite', async () => {
    admin.tables.accounts = [];
    const result = await invite({
      email: ' New@Example.TEST ',
      profileKind: 'educator',
      mode: 'invite',
      linkType: 'invite',
    });

    const [account] = admin.tables.accounts!;
    expect(account).toMatchObject({
      org_id: 'org-1',
      email: 'new@example.test',
      status: 'invited',
      primary_role: 'educator',
      role_status: 'active',
      created_by: 'admin-account',
      updated_by: 'admin-account',
    });
    expect(account!.onboarding_completed_at).toEqual(expect.any(String));
    expect(admin.tables.profiles).toEqual([
      expect.objectContaining({
        org_id: 'org-1',
        account_id: account!.id,
        kind: 'educator',
        status: 'invited',
        ui_theme_key: 'teal',
      }),
    ]);
    expect(admin.tables.user_roles).toEqual([
      expect.objectContaining({
        org_id: 'org-1',
        account_id: account!.id,
        role_key: 'educator',
        assigned_by: 'admin-account',
      }),
    ]);
    expect(seedDefaults).toHaveBeenCalledWith('token', {
      orgId: 'org-1',
      profileId: admin.tables.profiles![0]!.id,
    });
    const redirectTo =
      'http://localhost:3000/auth/callback?profileKind=educator&org=academy&intent=get-started';
    expect(inviteUserByEmail).toHaveBeenCalledWith('new@example.test', { redirectTo });
    expect(generateLink).toHaveBeenCalledWith({
      type: 'invite',
      email: 'new@example.test',
      options: { redirectTo },
    });
    expect(result).toEqual({
      email: 'new@example.test',
      inviteUrl: 'http://localhost:3000/auth/callback?token=x',
      actionLink: 'http://localhost:3000/auth/callback?token=x',
      emailSent: true,
      alreadyRegistered: false,
    });
  });

  it('re-invites an existing account and removes other signed-in accounts for that email', async () => {
    admin.tables.accounts!.push({
      id: 'existing',
      org_id: 'org-1',
      email: 'other@example.test',
      status: 'invited',
      deleted_at: null,
    });
    admin.tables.accounts!.push({
      id: 'dup',
      org_id: 'org-1',
      email: 'OTHER@example.test',
      auth_user_id: 'auth-dup',
      deleted_at: null,
    });
    await invite({
      email: 'other@example.test',
      profileKind: 'guardian',
      mode: 'invite',
    });
    expect(admin.tables.accounts!.map((row) => row.id).sort()).toEqual([
      'existing',
      'stale',
    ]);
    expect(admin.tables.accounts!.find((row) => row.id === 'existing')).toMatchObject({
      status: 'invited',
      primary_role: 'guardian',
    });
    expect(seedDefaults).not.toHaveBeenCalled();
  });

  it('falls back to a login link when the email already has a sign-in', async () => {
    admin.tables.accounts = [];
    inviteUserByEmail.mockResolvedValueOnce({
      error: { status: 422, message: 'exists' },
    });
    const result = await invite({
      email: 'new@example.test',
      profileKind: 'staff',
      mode: 'invite',
    });
    expect(generateLink).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'magiclink' }),
    );
    expect(result).toMatchObject({ emailSent: false, alreadyRegistered: true });
  });

  it('refuses to invite an active account, writing nothing', async () => {
    admin.tables.accounts!.push({
      id: 'active',
      org_id: 'org-1',
      email: 'active@example.test',
      status: 'active',
      deleted_at: null,
    });
    await expect(
      invite({ email: 'active@example.test', profileKind: 'guardian', mode: 'invite' }),
    ).rejects.toThrow('Account already active; use Generate a login link instead.');
    expect(admin.tables.user_roles).toEqual([]);
    expect(inviteUserByEmail).not.toHaveBeenCalled();
  });

  it('sends a login link to a bare-origin redirect with the auth callback added', async () => {
    await invite({
      email: 'new@example.test',
      profileKind: 'staff',
      mode: 'link',
      linkType: 'magiclink',
      intent: 'login',
      redirectTo: 'https://app.example.com',
    });
    const redirectTo =
      'https://app.example.com/auth/callback?profileKind=staff&org=academy&intent=login';
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: 'new@example.test',
      options: { emailRedirectTo: redirectTo },
    });
    expect(generateLink).toHaveBeenCalledWith({
      type: 'magiclink',
      email: 'new@example.test',
      options: { redirectTo },
    });
    expect(inviteUserByEmail).not.toHaveBeenCalled();
  });

  it('rejects a bad email or profile kind', async () => {
    await expect(invite({ email: 'nope', profileKind: 'guardian' })).rejects.toThrow(
      'Valid email is required.',
    );
    await expect(
      invite({ email: 'a@example.test', profileKind: 'owner' }),
    ).rejects.toThrow('Valid profile kind is required.');
  });

  it('invites an existing account row by id, in the same organization only', async () => {
    admin.tables.accounts!.push(
      {
        id: 'row',
        org_id: 'org-1',
        email: 'row@example.test',
        status: 'invited',
        deleted_at: null,
      },
      {
        id: 'foreign',
        org_id: 'org-2',
        email: 'f@example.test',
        status: 'invited',
        deleted_at: null,
      },
    );
    await service.inviteAccount('auth-admin', 'token', 'org-1', 'row', {
      redirectBaseUrl: BASE,
      mode: 'link',
    });
    expect(generateLink).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'magiclink', email: 'row@example.test' }),
    );
    await expect(
      service.inviteAccount('auth-admin', 'token', 'org-1', 'foreign', {
        redirectBaseUrl: BASE,
      }),
    ).rejects.toThrow('Account or email not found');
  });
});

describe('remove', () => {
  beforeEach(() => {
    admin = Object.assign(
      createFakeSupabase({
        accounts: [
          { id: 'kid', org_id: 'org-1', auth_user_id: null, deleted_at: null },
          { id: 'mum', org_id: 'org-1', auth_user_id: 'auth-mum', deleted_at: null },
          {
            id: 'mum-elsewhere',
            org_id: 'org-2',
            auth_user_id: 'auth-mum',
            deleted_at: null,
          },
          { id: 'solo', org_id: 'org-1', auth_user_id: 'auth-solo', deleted_at: null },
          { id: 'foreign', org_id: 'org-2', auth_user_id: null, deleted_at: null },
        ],
        profiles: [
          { id: 'kid-profile', org_id: 'org-1', account_id: 'kid' },
          { id: 'mum-profile', org_id: 'org-1', account_id: 'mum' },
        ],
        family_links: [
          {
            id: 'link',
            org_id: 'org-1',
            guardian_account_id: 'mum',
            child_account_id: 'kid',
          },
          {
            id: 'other',
            org_id: 'org-1',
            guardian_account_id: 'x',
            child_account_id: 'y',
          },
        ],
      }),
      { auth: { admin: { deleteUser: deleteAuthUser } } },
    );
  });

  it('removes only the account records when there is no sign-in', async () => {
    await expect(service.remove('auth-admin', 'org-1', 'kid')).resolves.toMatchObject({
      action: 'delete-account',
      success: true,
    });
    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-admin',
      'org-1',
      'users.remove',
    );
    expect(admin.tables.accounts!.map((row) => row.id)).toEqual([
      'mum',
      'mum-elsewhere',
      'solo',
      'foreign',
    ]);
    expect(admin.tables.profiles!.map((row) => row.id)).toEqual(['mum-profile']);
    expect(admin.tables.family_links!.map((row) => row.id)).toEqual(['other']);
    expect(deleteAuthUser).not.toHaveBeenCalled();
  });

  it('keeps the sign-in of someone in another workspace, removing this one’s records', async () => {
    await service.remove('auth-admin', 'org-1', 'mum');
    expect(deleteAuthUser).not.toHaveBeenCalled();
    expect(admin.tables.accounts!.map((row) => row.id)).toEqual([
      'kid',
      'mum-elsewhere',
      'solo',
      'foreign',
    ]);
    expect(admin.tables.family_links!.map((row) => row.id)).toEqual(['other']);
  });

  it('deletes the sign-in of someone only in this workspace', async () => {
    await service.remove('auth-admin', 'org-1', 'solo');
    expect(deleteAuthUser).toHaveBeenCalledWith('auth-solo');
    expect(admin.tables.accounts!.map((row) => row.id)).not.toContain('solo');
  });

  it('404s for an unknown account, or one in another organization', async () => {
    await expect(service.remove('auth-admin', 'org-1', 'missing')).rejects.toThrow(
      'Account not found',
    );
    await expect(service.remove('auth-admin', 'org-1', 'foreign')).rejects.toThrow(
      'Account not found',
    );
    expect(admin.tables.accounts).toHaveLength(5);
  });
});
