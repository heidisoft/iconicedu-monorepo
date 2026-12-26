import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { MyAccountsService } from './my-accounts.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * The signed-in person's accounts and, in one workspace, the profiles they can be
 * (ADR-038 phase 4d), in place of the web's account, role and family-view reads.
 */
const service = new MyAccountsService();
let db: FakeSupabase;
const me = { id: 'user-1' };

const profile = (values: Record<string, unknown>) => ({
  org_id: 'org-1',
  status: 'active',
  display_name: null,
  deleted_at: null,
  ...values,
});

beforeEach(() => {
  db = createFakeSupabase({
    accounts: [
      {
        id: 'acct-2',
        org_id: 'org-2',
        auth_user_id: 'user-1',
        active_profile_id: null,
        created_at: '2026-02-01',
        deleted_at: null,
      },
      {
        id: 'acct-1',
        org_id: 'org-1',
        auth_user_id: 'user-1',
        active_profile_id: 'stale',
        created_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'other',
        org_id: 'org-1',
        auth_user_id: 'user-9',
        active_profile_id: null,
        created_at: '2026-01-01',
        deleted_at: null,
      },
    ],
    orgs: [
      { id: 'org-1', name: 'Alpha', slug: 'alpha', deleted_at: null },
      { id: 'org-2', name: 'Beta', slug: 'beta', deleted_at: null },
    ],
    user_roles: [
      {
        id: 'r1',
        org_id: 'org-1',
        account_id: 'acct-1',
        role_key: 'guardian',
        assigned_by: null,
        assigned_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'r2',
        org_id: 'org-2',
        account_id: 'acct-2',
        role_key: 'educator',
        assigned_by: null,
        assigned_at: '2026-01-01',
        deleted_at: null,
      },
    ],
    profiles: [
      profile({
        id: 'parent',
        account_id: 'acct-1',
        kind: 'guardian',
        display_name: 'Pat',
        created_at: '2026-01-02',
      }),
      profile({
        id: 'tutor-me',
        account_id: 'acct-1',
        kind: 'educator',
        created_at: '2026-01-01',
      }),
      profile({
        id: 'kid',
        account_id: 'kid-acct',
        kind: 'child',
        display_name: 'Kid',
        created_at: '2026-01-03',
      }),
      profile({
        id: 'kid-gone',
        account_id: 'kid-acct-2',
        kind: 'child',
        status: 'deleted',
        created_at: '2026-01-04',
      }),
    ],
    family_links: [
      {
        org_id: 'org-1',
        guardian_account_id: 'acct-1',
        child_account_id: 'kid-acct',
        deleted_at: null,
      },
      {
        org_id: 'org-1',
        guardian_account_id: 'acct-1',
        child_account_id: 'kid-acct-2',
        deleted_at: null,
      },
    ],
  });
  (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
});

it('lists the person’s accounts, oldest first, with each workspace and its roles', async () => {
  const mine = await service.mine(me, 'token');
  expect(
    mine.map((item) => [
      item.account.id,
      item.org?.slug,
      item.roles.map((r) => r.role_key),
    ]),
  ).toEqual([
    ['acct-1', 'alpha', ['guardian']],
    ['acct-2', 'beta', ['educator']],
  ]);
});

it('resolves the profiles a parent can be, and repairs a stale active profile', async () => {
  const view = await service.familyView(me, 'token', 'acct-1');
  // The stale active profile falls back to the newest of the account's own.
  expect(view.activeProfile.id).toBe('parent');
  expect(view.account).toMatchObject({ id: 'acct-1', active_profile_id: 'parent' });
  expect(view.guardianProfile?.id).toBe('parent');
  expect(view.accountProfiles.map((row) => row.id)).toEqual(['parent', 'tutor-me']);
  expect(view.linkedChildProfiles.map((row) => row.id)).toEqual(['kid']);
  expect(db.tables.accounts.find((row) => row.id === 'acct-1')).toMatchObject({
    active_profile_id: 'parent',
    updated_by: 'user-1',
  });
});

it('keeps a valid active profile and finds the guardian among the others', async () => {
  db.tables.accounts.find((row) => row.id === 'acct-1')!.active_profile_id = 'tutor-me';
  const view = await service.familyView(me, 'token', 'acct-1');
  expect(view.activeProfile.id).toBe('tutor-me');
  expect(view.guardianProfile?.id).toBe('parent');
  expect(db.tables.accounts.find((row) => row.id === 'acct-1')).not.toHaveProperty(
    'updated_by',
  );
});

it('refuses someone else’s account, and one with no profile', async () => {
  await expect(service.familyView(me, 'token', 'other')).rejects.toMatchObject({
    status: 403,
  });
  await expect(service.familyView(me, 'token', 'acct-2')).rejects.toMatchObject({
    status: 404,
  });
});

it('lists a parent’s family links, and only on their own account (ADR-038 5a)', async () => {
  const links = await service.familyLinks(me, 'token', 'acct-1');
  expect(links.map((link) => link.child_account_id).sort()).toEqual([
    'kid-acct',
    'kid-acct-2',
  ]);
  await expect(service.familyLinks(me, 'token', 'other')).rejects.toMatchObject({
    status: 403,
  });
});
