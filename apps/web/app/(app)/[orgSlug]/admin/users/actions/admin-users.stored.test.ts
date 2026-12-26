import { beforeEach, describe, expect, it, vi } from 'vitest';

import { inviteAdminUserAction } from './invite-user';
import { POST as deleteUser } from '@iconicedu/web/app/api/admin/users/delete-user/route';
import {
  createFakeSupabase,
  type FakeSupabase,
} from '@iconicedu/web/lib/testing/fake-supabase';

/**
 * Characterization (ADR-038 phase 3), written before inviting and deleting
 * people move to apps/api: what the tables hold afterwards. `admin` stands for
 * the service role, `session` for the signed-in admin.
 */
let admin: FakeSupabase & { auth?: unknown };
let session: FakeSupabase & { auth?: unknown };
const inviteUserByEmail = vi.fn();
const generateLink = vi.fn();
const signInWithOtp = vi.fn();
const deleteAuthUser = vi.fn();
const seedDefaults = vi.fn();

vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers({ host: 'localhost:3000', 'x-forwarded-proto': 'http' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => session),
}));
vi.mock('@iconicedu/web/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => admin),
}));
vi.mock('@iconicedu/web/lib/admin/require-admin-org-context', () => ({
  requireAdminOrgContext: vi.fn(async () => ({
    ok: true,
    orgId: 'org-1',
    actorProfileId: 'admin-profile',
  })),
}));
vi.mock('@iconicedu/web/lib/profile/queries/notification-defaults-seed.query', () => ({
  seedSignupDefaultNotificationPreferences: (...args: unknown[]) => seedDefaults(...args),
}));
vi.mock('@iconicedu/web/lib/auth/admin', () => ({
  createAuthAdminService: () => ({
    deleteUser: (...args: unknown[]) => deleteAuthUser(...args),
  }),
}));

const ADMIN = {
  id: 'admin-account',
  org_id: 'org-1',
  auth_user_id: 'auth-admin',
  status: 'active',
  deleted_at: null,
};

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  inviteUserByEmail.mockResolvedValue({ error: null });
  generateLink.mockResolvedValue({
    data: { properties: { action_link: 'http://localhost:3000/auth/callback?token=x' } },
    error: null,
  });
  signInWithOtp.mockResolvedValue({ error: null });
  deleteAuthUser.mockResolvedValue({ user: null });
  seedDefaults.mockResolvedValue({ error: null });
  session = Object.assign(createFakeSupabase({ accounts: [ADMIN] }), {
    auth: { getUser: async () => ({ data: { user: { id: 'auth-admin' } } }) },
  });
});

describe('inviteAdminUserAction', () => {
  beforeEach(() => {
    admin = Object.assign(
      createFakeSupabase({
        orgs: [{ id: 'org-1', slug: 'academy', deleted_at: null }],
        accounts: [
          // An older sign-in for the same email, which the invite replaces.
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
        auth: { signInWithOtp, admin: { inviteUserByEmail, generateLink } },
      },
    );
  });

  it('creates an invited account with its role and profile, and emails the invite', async () => {
    admin.tables.accounts = [];
    const result = await inviteAdminUserAction(
      form({
        email: ' New@Example.TEST ',
        profileKind: 'educator',
        mode: 'invite',
        linkType: 'invite',
      }),
    );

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
    expect(seedDefaults).toHaveBeenCalledWith(
      expect.anything(),
      'org-1',
      admin.tables.profiles![0]!.id,
    );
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
    await inviteAdminUserAction(
      form({ email: 'other@example.test', profileKind: 'guardian', mode: 'invite' }),
    );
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
    const result = await inviteAdminUserAction(
      form({ email: 'new@example.test', profileKind: 'staff', mode: 'invite' }),
    );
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
      inviteAdminUserAction(
        form({ email: 'active@example.test', profileKind: 'guardian', mode: 'invite' }),
      ),
    ).rejects.toThrow('Account already active; use Generate a login link instead.');
    expect(admin.tables.user_roles).toEqual([]);
    expect(inviteUserByEmail).not.toHaveBeenCalled();
  });

  it('sends a login link to a bare-origin redirect with the auth callback added', async () => {
    await inviteAdminUserAction(
      form({
        email: 'new@example.test',
        profileKind: 'staff',
        mode: 'link',
        linkType: 'magiclink',
        intent: 'login',
        redirectTo: 'https://app.example.com',
      }),
    );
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
    await expect(
      inviteAdminUserAction(form({ email: 'nope', profileKind: 'guardian' })),
    ).rejects.toThrow('Valid email is required.');
    await expect(
      inviteAdminUserAction(form({ email: 'a@example.test', profileKind: 'owner' })),
    ).rejects.toThrow('Valid profile kind is required.');
  });
});

describe('POST /api/admin/users/delete-user', () => {
  const request = (accountId: string) =>
    new Request('http://localhost/api/admin/users/delete-user', {
      method: 'POST',
      body: JSON.stringify({ accountId }),
    });

  beforeEach(() => {
    admin = createFakeSupabase({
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
        { id: 'other', org_id: 'org-1', guardian_account_id: 'x', child_account_id: 'y' },
      ],
    });
  });

  it('removes only the account records when there is no sign-in', async () => {
    const response = await deleteUser(request('kid'));
    expect(await response.json()).toMatchObject({
      action: 'delete-account',
      success: true,
    });
    expect(admin.tables.accounts!.map((row) => row.id)).toEqual([
      'mum',
      'mum-elsewhere',
      'solo',
    ]);
    expect(admin.tables.profiles!.map((row) => row.id)).toEqual(['mum-profile']);
    expect(admin.tables.family_links!.map((row) => row.id)).toEqual(['other']);
    expect(deleteAuthUser).not.toHaveBeenCalled();
  });

  it('keeps the sign-in of someone in another workspace, removing this one’s records', async () => {
    await deleteUser(request('mum'));
    expect(deleteAuthUser).not.toHaveBeenCalled();
    expect(admin.tables.accounts!.map((row) => row.id)).toEqual([
      'kid',
      'mum-elsewhere',
      'solo',
    ]);
    expect(admin.tables.family_links!.map((row) => row.id)).toEqual(['other']);
  });

  it('deletes the sign-in of someone only in this workspace', async () => {
    await deleteUser(request('solo'));
    expect(deleteAuthUser).toHaveBeenCalledWith('auth-solo', false);
  });

  it('404s for an unknown account', async () => {
    const response = await deleteUser(request('missing'));
    expect(response.status).toBe(404);
  });
});
