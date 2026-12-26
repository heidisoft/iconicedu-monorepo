import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { SignInService } from './sign-in.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

/**
 * What happens to a person's account when they sign in or start signing up
 * (ADR-038 phase 4e), ported from the web's `/api/accounts/activate` and
 * `/api/accounts/login-eligibility` routes, which used the service role too.
 */
const service = new SignInService();
let db: FakeSupabase;
const ORG = 'org-1';
const user = { id: 'user-1', email: 'Pat@Example.invalid' };

const account = (values: Record<string, unknown>) => ({
  org_id: ORG,
  auth_user_id: null,
  email: null,
  status: 'active',
  primary_role: null,
  created_at: '2026-01-01',
  deleted_at: null,
  ...values,
});

beforeEach(() => {
  db = createFakeSupabase({
    orgs: [
      { id: ORG, name: 'Alpha', slug: 'alpha', deleted_at: null },
      { id: 'org-2', name: 'Beta', slug: 'beta', deleted_at: null },
    ],
    accounts: [],
    user_roles: [],
    profiles: [],
  });
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(db);
});

describe('signing in', () => {
  it('says an unknown workspace is unknown', async () => {
    await expect(
      service.signIn(user, { orgSlug: 'nope', intent: 'login' }),
    ).resolves.toEqual({
      status: 'invalid_org',
    });
  });

  it('accepts an invitation, but never lifts a suspension', async () => {
    db.tables.accounts.push(
      account({ id: 'a1', auth_user_id: 'user-1', status: 'invited' }),
      account({ id: 'a2', org_id: 'org-2', auth_user_id: 'user-1', status: 'suspended' }),
    );
    db.tables.user_roles.push({
      id: 'r1',
      org_id: ORG,
      account_id: 'a1',
      role_key: 'guardian',
      deleted_at: null,
    });
    const result = await service.signIn(user, { orgSlug: 'alpha', intent: 'login' });
    expect(result).toMatchObject({
      status: 'active',
      account: { id: 'a1', status: 'active' },
      roles: [expect.objectContaining({ role_key: 'guardian' })],
      org: { id: ORG, slug: 'alpha' },
    });
    const suspended = await service.signIn(user, { orgSlug: 'beta', intent: 'login' });
    expect(suspended).toMatchObject({
      status: 'active',
      account: { id: 'a2', status: 'suspended' },
    });
  });

  it('uses the first account, or the preferred workspace, when none is named', async () => {
    db.tables.accounts.push(
      account({
        id: 'a2',
        org_id: 'org-2',
        auth_user_id: 'user-1',
        created_at: '2026-02-01',
      }),
      account({ id: 'a1', auth_user_id: 'user-1', created_at: '2026-01-01' }),
    );
    expect((await service.signIn(user, { intent: 'login' })).account?.id).toBe('a1');
    expect(
      (await service.signIn(user, { intent: 'login', preferSlug: 'beta' })).account?.id,
    ).toBe('a2');
  });

  it('sends someone with no account here to set one up when signing in', async () => {
    await expect(
      service.signIn(user, { orgSlug: 'alpha', intent: 'login' }),
    ).resolves.toEqual({
      status: 'needs_org_setup',
      org: { id: ORG, slug: 'alpha' },
    });
    expect(db.tables.accounts).toHaveLength(0);
  });

  it('links the invited account for their email when they start signing up', async () => {
    db.tables.accounts.push(
      account({ id: 'invited', email: 'pat@example.invalid', status: 'invited' }),
    );
    const result = await service.signIn(user, {
      orgSlug: 'alpha',
      intent: 'get-started',
    });
    expect(result).toMatchObject({
      status: 'active',
      account: { id: 'invited', auth_user_id: 'user-1' },
    });
    expect(db.tables.profiles).toEqual([
      expect.objectContaining({
        account_id: 'invited',
        kind: 'guardian',
        avatar_seed: 'invited',
      }),
    ]);
  });

  it('never takes over an account someone else already claimed', async () => {
    db.tables.accounts.push(
      account({ id: 'theirs', email: 'pat@example.invalid', auth_user_id: 'user-2' }),
    );
    await service.signIn(user, { orgSlug: 'alpha', intent: 'get-started' });
    expect(db.tables.accounts.find((row) => row.id === 'theirs')).toMatchObject({
      auth_user_id: 'user-2',
    });
  });

  it('makes an account and a starter profile for someone new', async () => {
    const result = await service.signIn(user, {
      orgSlug: 'alpha',
      intent: 'get-started',
    });
    expect(result.status).toBe('active');
    expect(db.tables.accounts).toEqual([
      expect.objectContaining({
        org_id: ORG,
        auth_user_id: 'user-1',
        email: 'pat@example.invalid',
        status: 'active',
      }),
    ]);
    expect(db.tables.profiles).toHaveLength(1);
    // A second visit adds nothing.
    await service.signIn(user, { orgSlug: 'alpha', intent: 'get-started' });
    expect(db.tables.accounts).toHaveLength(1);
    expect(db.tables.profiles).toHaveLength(1);
  });
});

describe('who may sign in', () => {
  it('needs a workspace and a valid email', async () => {
    await expect(
      service.loginEligibility({ orgSlug: '', email: 'a@b.co' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.loginEligibility({ orgSlug: 'alpha', email: 'nope' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.loginEligibility({ orgSlug: 'zzz', email: 'a@b.co' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('explains each account state', async () => {
    db.tables.accounts.push(
      account({ id: 'a', email: 'ok@example.invalid', status: 'active' }),
      account({ id: 'b', email: 'inv@example.invalid', status: 'invited' }),
      account({ id: 'c', email: 'sus@example.invalid', status: 'suspended' }),
    );
    const check = (email: string) =>
      service.loginEligibility({ orgSlug: 'Alpha', email });
    await expect(check(' OK@example.invalid ')).resolves.toEqual({ eligible: true });
    await expect(check('inv@example.invalid')).resolves.toMatchObject({
      eligible: false,
      reason: 'signup_required',
    });
    await expect(check('sus@example.invalid')).resolves.toMatchObject({
      eligible: false,
      reason: 'suspended',
    });
    await expect(check('new@example.invalid')).resolves.toMatchObject({
      eligible: false,
      reason: 'missing_account',
    });
  });
});
