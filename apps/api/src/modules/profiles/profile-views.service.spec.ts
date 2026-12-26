import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createFakeSupabase } from '../../../test/fake-supabase';
import { ProfileViewsService } from './profile-views.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * `POST /profiles/views` (ADR-038 phase 4c): any profiles the reader may see, as
 * the web's `buildUserProfileById` and `buildUserProfilesByIds` built them.
 */
const ORG = 'org-1';
const list = jest.fn();
const listScopes = jest.fn();
const service = new ProfileViewsService({ list, listScopes } as never);

const profile = (values: Record<string, unknown>) => ({
  org_id: ORG,
  display_name: null,
  first_name: null,
  last_name: null,
  avatar_source: 'seed',
  avatar_url: null,
  avatar_seed: 'seed',
  status: 'active',
  ui_theme_key: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  deleted_at: null,
  ...values,
});

beforeEach(() => {
  list.mockReset().mockResolvedValue([]);
  listScopes.mockReset().mockResolvedValue([]);
  const db = createFakeSupabase({
    profiles: [
      profile({ id: 'tutor', account_id: 'a1', kind: 'educator', display_name: 'Tutor' }),
      profile({
        id: 'parent',
        account_id: 'a2',
        kind: 'guardian',
        display_name: 'Parent',
      }),
      profile({ id: 'kid', account_id: 'a3', kind: 'child', display_name: 'Kid' }),
      profile({ id: 'elsewhere', org_id: 'org-2', account_id: 'a4', kind: 'staff' }),
      profile({ id: 'gone', account_id: 'a5', kind: 'staff', deleted_at: '2026-02-01' }),
    ],
    profile_presence: [],
    educator_profiles: [{ profile_id: 'tutor', headline: 'Maths', deleted_at: null }],
    educator_profile_subjects: [
      { profile_id: 'tutor', subject: 'Math', deleted_at: null },
    ],
    educator_profile_grade_levels: [],
    educator_profile_curriculum_tags: [],
    educator_profile_badges: [],
    educator_availabilities: [],
    guardian_profiles: [],
    family_links: [
      {
        org_id: ORG,
        guardian_account_id: 'a2',
        child_account_id: 'a3',
        deleted_at: null,
      },
    ],
    family_link_invites: [
      {
        id: 'inv',
        org_id: ORG,
        created_by_account_id: 'a2',
        status: 'pending',
        deleted_at: null,
        created_at: '2026-01-01',
      },
    ],
    child_profiles: [],
    child_profile_grade_level: [],
    profile_private_details: [{ profile_id: 'kid', city: 'Leeds', postal_code: 'LS1' }],
    accounts: [],
  });
  (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
});

it('builds each profile with its kind, in the order asked', async () => {
  const views = await service.byIds('token', {
    profileIds: ['parent', 'tutor', 'parent'],
  });
  expect(views.map((view) => [view.ids.id, view.kind])).toEqual([
    ['parent', 'guardian'],
    ['tutor', 'educator'],
  ]);
  expect(views[1]).toMatchObject({ headline: 'Maths', subjects: ['Math'] });
  const parent = views[0] as { children: { total: number }; familyInvites?: unknown };
  expect(parent.children.total).toBe(1);
  // Invites and private details belong to the signed-in person's own view only.
  expect(parent.familyInvites).toBeUndefined();
  expect(list).toHaveBeenCalledWith('token', { orgId: ORG, profileId: 'tutor' });
});

it('leaves out deleted profiles, unknown ids and other workspaces when asked', async () => {
  const views = await service.byIds('token', {
    profileIds: ['kid', 'elsewhere', 'gone', 'missing'],
    orgId: ORG,
  });
  expect(views.map((view) => view.ids.id)).toEqual(['kid']);
  expect(views[0]).toMatchObject({ location: { city: null } });
});

it('accepts nothing but a short list of ids', async () => {
  await expect(service.byIds('token', { profileIds: 'tutor' })).resolves.toEqual([]);
  await expect(
    service.byIds('token', {
      profileIds: Array.from({ length: 201 }, (_, i) => `p${i}`),
    }),
  ).rejects.toMatchObject({ status: 400 });
});
