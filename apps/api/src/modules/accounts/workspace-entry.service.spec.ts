import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { WorkspaceEntryService } from './workspace-entry.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * Entering a workspace (ADR-038 phase 4a), ported from the web's
 * `getOrCreateAccount` and the avatar repair `buildSidebarUser` made while it
 * rendered. Everything runs with the person's session, as it did, so
 * row-level security still decides.
 */
const ORG = 'org-1';
const service = new WorkspaceEntryService();
let db: FakeSupabase;
let user: Record<string, unknown>;

function seed(rows: Record<string, Array<Record<string, unknown>>>) {
  db = createFakeSupabase({
    accounts: [],
    profiles: [],
    family_link_invites: [],
    ...rows,
  });
  Object.assign(db, {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  });
  (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
}

beforeEach(() => {
  user = {
    id: 'auth-1',
    email: 'Pat@Example.invalid',
    app_metadata: {},
    user_metadata: {},
  };
});

const account = (values: Record<string, unknown>) => ({
  id: 'acct-1',
  org_id: ORG,
  auth_user_id: 'auth-1',
  email: 'pat@example.invalid',
  status: 'active',
  active_profile_id: 'profile-1',
  created_at: '2026-01-01',
  deleted_at: null,
  ...values,
});

it('returns the person’s account in the workspace, with their family invite', async () => {
  seed({
    accounts: [account({})],
    family_link_invites: [
      {
        id: 'invite-1',
        org_id: ORG,
        invited_email: 'pat@example.invalid',
        status: 'pending',
        deleted_at: null,
      },
      {
        id: 'revoked',
        org_id: ORG,
        invited_email: 'pat@example.invalid',
        status: 'revoked',
        deleted_at: null,
      },
    ],
  });
  const result = await service.enter('token', ORG);
  expect(result.account).toMatchObject({ id: 'acct-1', org_id: ORG });
  expect(result.invite).toMatchObject({ id: 'invite-1' });
});

it('links an account made for the person’s email before they signed in', async () => {
  seed({ accounts: [account({ auth_user_id: null, status: 'invited' })] });
  const result = await service.enter('token', ORG);
  expect(result.account).toMatchObject({
    id: 'acct-1',
    auth_user_id: 'auth-1',
    status: 'active',
  });
  expect(db.tables.accounts![0]).toMatchObject({
    auth_user_id: 'auth-1',
    updated_by: 'auth-1',
  });
});

it('creates an account when there is none', async () => {
  seed({});
  const result = await service.enter('token', ORG);
  expect(result.account).toMatchObject({
    org_id: ORG,
    auth_user_id: 'auth-1',
    email: 'Pat@Example.invalid',
    preferred_contact_channels: ['email'],
    status: 'active',
  });
  expect(result.invite).toBeNull();
});

it('reports a refused account write', async () => {
  seed({});
  db.failNextWrite('accounts', {
    message: 'new row violates row-level security policy',
    code: '42501',
  });
  await expect(service.enter('token', ORG)).rejects.toThrow();
});

describe('a Google sign-in photo', () => {
  beforeEach(() => {
    user = {
      ...user,
      app_metadata: { provider: 'google' },
      user_metadata: { avatar_url: ' https://photos.example.invalid/pat.jpg ' },
    };
  });

  it('becomes the photo of the person’s own profile while it still has the seed', async () => {
    seed({
      accounts: [account({})],
      profiles: [
        {
          id: 'profile-1',
          org_id: ORG,
          account_id: 'acct-1',
          avatar_source: 'seed',
          avatar_url: null,
          avatar_updated_at: null,
          deleted_at: null,
        },
      ],
    });
    await service.enter('token', ORG);
    expect(db.tables.profiles![0]).toMatchObject({
      avatar_source: 'external',
      avatar_url: 'https://photos.example.invalid/pat.jpg',
    });
  });

  it('never replaces a photo the person chose or removed', async () => {
    seed({
      accounts: [account({})],
      profiles: [
        {
          id: 'profile-1',
          org_id: ORG,
          account_id: 'acct-1',
          avatar_source: 'seed',
          avatar_url: null,
          avatar_updated_at: '2026-02-01',
          deleted_at: null,
        },
      ],
    });
    await service.enter('token', ORG);
    expect(db.tables.profiles![0]).toMatchObject({
      avatar_source: 'seed',
      avatar_url: null,
    });
  });

  it('is only adopted from Google', async () => {
    user = { ...user, app_metadata: { provider: 'email' } };
    seed({
      accounts: [account({})],
      profiles: [
        {
          id: 'profile-1',
          org_id: ORG,
          account_id: 'acct-1',
          avatar_source: 'seed',
          avatar_url: null,
          avatar_updated_at: null,
          deleted_at: null,
        },
      ],
    });
    await service.enter('token', ORG);
    expect(db.tables.profiles![0].avatar_source).toBe('seed');
  });
});

it('needs the workspace', async () => {
  seed({});
  await expect(service.enter('token', '')).rejects.toThrow('orgId is required');
});
