import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { PersonasService } from './personas.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * Adding a profile of another kind and choosing which one to use (ADR-038 phase
 * 4e), ported from the web's persona actions. The person's session writes, so
 * row-level security decides too.
 */
const service = new PersonasService();
let db: FakeSupabase;
const me = { id: 'user-1' };

beforeEach(() => {
  db = createFakeSupabase({
    accounts: [
      {
        id: 'acct',
        org_id: 'org-1',
        auth_user_id: 'user-1',
        primary_role: 'guardian',
        active_profile_id: 'parent',
        deleted_at: null,
      },
      {
        id: 'owner',
        org_id: 'org-1',
        auth_user_id: 'user-1',
        primary_role: 'owner',
        active_profile_id: null,
        deleted_at: null,
      },
      {
        id: 'other',
        org_id: 'org-1',
        auth_user_id: 'user-9',
        primary_role: 'guardian',
        deleted_at: null,
      },
    ],
    user_roles: [
      {
        id: 'r1',
        org_id: 'org-1',
        account_id: 'acct',
        role_key: 'guardian',
        deleted_at: null,
      },
      {
        id: 'r2',
        org_id: 'org-1',
        account_id: 'acct',
        role_key: 'educator',
        deleted_at: null,
      },
    ],
    profiles: [
      {
        id: 'parent',
        org_id: 'org-1',
        account_id: 'acct',
        kind: 'guardian',
        display_name: 'Pat',
        avatar_source: 'upload',
        avatar_url: 'org-1/avatars/parent/a.jpg',
        avatar_seed: 's',
        timezone: 'Europe/London',
        locale: 'en-GB',
        status: 'active',
        ui_theme_key: 'rose',
        created_at: '2026-01-01',
        deleted_at: null,
      },
    ],
  });
  (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
});

describe('adding a persona', () => {
  it('copies the active profile’s look into a new profile of a kind their roles allow', async () => {
    const result = await service.add(me, 'token', 'acct', { kind: 'educator' });
    expect(result).toEqual({
      success: true,
      profileId: expect.any(String),
      kind: 'educator',
    });
    expect(db.tables.profiles[1]).toMatchObject({
      org_id: 'org-1',
      account_id: 'acct',
      kind: 'educator',
      display_name: 'Pat',
      avatar_source: 'upload',
      timezone: 'Europe/London',
      ui_theme_key: 'rose',
    });
  });

  it('refuses a kind without the role, one they have, and an unknown kind', async () => {
    await expect(
      service.add(me, 'token', 'acct', { kind: 'staff' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.add(me, 'token', 'acct', { kind: 'guardian' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.add(me, 'token', 'acct', { kind: 'system' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('lets an owner add a staff profile, and nobody touch another’s account', async () => {
    await expect(
      service.add(me, 'token', 'owner', { kind: 'staff' }),
    ).resolves.toMatchObject({ kind: 'staff' });
    await expect(
      service.add(me, 'token', 'other', { kind: 'educator' }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('switching persona', () => {
  beforeEach(() => {
    db.tables.profiles.push({
      id: 'tutor',
      org_id: 'org-1',
      account_id: 'acct',
      kind: 'educator',
      created_at: '2026-01-02',
      deleted_at: null,
    });
  });

  it('sets the active profile, by kind or by id', async () => {
    await expect(
      service.switchActive(me, 'token', 'acct', { kind: 'educator' }),
    ).resolves.toEqual({
      success: true,
      profileId: 'tutor',
      kind: 'educator',
    });
    expect(db.tables.accounts[0]).toMatchObject({
      active_profile_id: 'tutor',
      updated_by: 'user-1',
    });
    await service.switchActive(me, 'token', 'acct', { profileId: 'parent' });
    expect(db.tables.accounts[0]!.active_profile_id).toBe('parent');
  });

  it('refuses a profile that is not theirs, or one their roles no longer allow', async () => {
    db.tables.profiles.push({
      id: 'elsewhere',
      org_id: 'org-1',
      account_id: 'other',
      kind: 'guardian',
      deleted_at: null,
    });
    await expect(
      service.switchActive(me, 'token', 'acct', { profileId: 'elsewhere' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.switchActive(me, 'token', 'acct', { kind: 'staff' }),
    ).rejects.toMatchObject({ status: 404 });
    db.tables.user_roles = db.tables.user_roles.filter(
      (role) => role.role_key !== 'educator',
    );
    await expect(
      service.switchActive(me, 'token', 'acct', { profileId: 'tutor' }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
