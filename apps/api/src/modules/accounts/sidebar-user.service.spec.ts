import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { ProfileViewsService } from '../profiles/profile-views.service';
import { SidebarUserService } from './sidebar-user.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
const mockPayAsked = jest.fn();
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/profile/pay-asked', () => ({
  readPayAsked: (...args: unknown[]) => mockPayAsked(...args),
}));

/**
 * The signed-in person's view for the web sidebar (ADR-038 phase 4b), ported
 * from `buildSidebarUser` and the profile builders. It reads with the person's
 * session, as the web did, so row-level security decides what comes back.
 */
const ORG = 'org-1';
const list = jest.fn();
const listScopes = jest.fn();
const service = new SidebarUserService(
  new ProfileViewsService({ list, listScopes } as never),
);
let db: FakeSupabase;
const createSignedUrls = jest.fn();

const profile = (values: Record<string, unknown>) => ({
  org_id: ORG,
  display_name: null,
  first_name: null,
  last_name: null,
  bio: null,
  avatar_source: 'seed',
  avatar_url: null,
  avatar_seed: 'seed-1',
  avatar_updated_at: null,
  timezone: 'Europe/London',
  locale: 'en-GB',
  preferred_currency: null,
  languages_spoken: null,
  status: 'active',
  country_code: 'GB',
  country_name: 'United Kingdom',
  region: null,
  ui_theme_key: 'teal',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
  deleted_at: null,
  ...values,
});

beforeEach(() => {
  list
    .mockReset()
    .mockResolvedValue([{ pref_key: 'messages', channels: ['email'], muted: null }]);
  listScopes.mockReset().mockResolvedValue([
    {
      scopeKind: 'channel',
      scopeId: 'c1',
      prefKey: 'messages',
      channels: ['push'],
      muted: true,
      mode: 'mentions',
      mutedUntil: null,
    },
    { scopeKind: 'other', scopeId: 'x', prefKey: 'messages', channels: [] },
  ]);
  createSignedUrls.mockReset().mockResolvedValue({
    data: [
      {
        path: `${ORG}/avatars/tutor/me.jpg`,
        signedUrl: 'https://signed.example.invalid/me.jpg',
      },
    ],
  });
  db = createFakeSupabase({
    accounts: [
      {
        id: 'parent-acct',
        org_id: ORG,
        auth_user_id: 'parent-user',
        email: 'pat@example.invalid',
        phone_e164: '+15550001',
        preferred_contact_channels: ['email', 'sms'],
        status: 'active',
        primary_role: 'guardian',
        active_profile_id: 'parent',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
        archived_at: null,
        deleted_at: null,
      },
      {
        id: 'tutor-acct',
        org_id: ORG,
        auth_user_id: 'tutor-user',
        email: 'tutor@example.invalid',
        preferred_contact_channels: null,
        status: 'active',
        primary_role: 'educator',
        active_profile_id: 'tutor',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
        archived_at: null,
        deleted_at: null,
      },
      {
        id: 'staff-acct',
        org_id: ORG,
        auth_user_id: 'staff-user',
        email: 'staff@example.invalid',
        status: 'active',
        primary_role: 'staff',
        active_profile_id: 'staff',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
        archived_at: null,
        deleted_at: null,
      },
    ],
    user_roles: [
      {
        id: 'r1',
        org_id: ORG,
        account_id: 'parent-acct',
        role_key: 'guardian',
        assigned_by: null,
        assigned_at: '2026-01-01',
        deleted_at: null,
      },
      {
        id: 'r2',
        org_id: ORG,
        account_id: 'parent-acct',
        role_key: 'educator',
        assigned_by: null,
        assigned_at: '2026-01-01',
        deleted_at: null,
      },
    ],
    profiles: [
      profile({
        id: 'parent',
        account_id: 'parent-acct',
        kind: 'guardian',
        display_name: 'Pat Morgan',
      }),
      profile({
        id: 'child',
        account_id: 'child-acct',
        kind: 'child',
        first_name: 'Sam',
        last_name: 'morgan',
      }),
      profile({
        id: 'tutor',
        account_id: 'tutor-acct',
        kind: 'educator',
        display_name: 'Tutor T',
        avatar_source: 'upload',
        avatar_url: `${ORG}/avatars/tutor/me.jpg`,
      }),
      profile({
        id: 'staff',
        account_id: 'staff-acct',
        kind: 'staff',
        display_name: 'Staff S',
      }),
      profile({
        id: 'stranger',
        account_id: 'stranger-acct',
        kind: 'child',
        display_name: 'Not mine',
      }),
    ],
    profile_presence: [
      {
        profile_id: 'parent',
        org_id: ORG,
        state_text: 'Around',
        state_emoji: null,
        state_expires_at: null,
        live_status: null,
        display_status: 'online',
        last_seen_at: '2026-01-02T00:00:00.000Z',
        presence_loaded: true,
        deleted_at: null,
      },
    ],
    profile_private_details: [
      { profile_id: 'parent', city: 'Leeds', postal_code: 'LS1' },
      { profile_id: 'child', city: 'Leeds', postal_code: 'LS1' },
    ],
    guardian_profiles: [
      {
        profile_id: 'parent',
        joined_date: '2025-09-01',
        session_notes_visibility: 'shared',
        deleted_at: null,
      },
    ],
    family_links: [
      {
        org_id: ORG,
        guardian_account_id: 'parent-acct',
        child_account_id: 'child-acct',
        deleted_at: null,
      },
    ],
    family_link_invites: [
      {
        id: 'inv-1',
        org_id: ORG,
        family_id: 'fam',
        invited_role: 'guardian',
        invited_email: 'co@example.invalid',
        status: 'pending',
        created_by_account_id: 'parent-acct',
        created_at: '2026-01-03',
        updated_at: '2026-01-03',
        max_uses: 1,
        uses: 0,
        deleted_at: null,
      },
      {
        id: 'inv-2',
        org_id: ORG,
        family_id: 'fam',
        invited_role: 'guardian',
        status: 'accepted',
        created_by_account_id: 'parent-acct',
        created_at: '2026-01-02',
        updated_at: '2026-01-02',
        max_uses: 1,
        uses: 1,
        deleted_at: null,
      },
    ],
    child_profiles: [
      {
        profile_id: 'child',
        birth_year: 2014,
        school_name: 'Hill School',
        interests: ['art'],
        deleted_at: null,
      },
    ],
    child_profile_grade_level: [
      {
        profile_id: 'child',
        grade_id: 'grade_5',
        grade_label: 'Grade 5',
        deleted_at: null,
      },
    ],
    educator_profiles: [
      {
        profile_id: 'tutor',
        headline: 'Maths tutor',
        certifications: [{ name: ' PGCE ', year: 2019 }, { name: '' }],
        identity_verification_status: 'verified',
        joined_date: null,
        deleted_at: null,
      },
    ],
    educator_profile_subjects: [
      { profile_id: 'tutor', subject: 'Math', deleted_at: null },
    ],
    educator_profile_grade_levels: [
      {
        profile_id: 'tutor',
        grade_id: 'grade_5',
        grade_label: 'Grade 5',
        deleted_at: null,
      },
    ],
    educator_profile_curriculum_tags: [],
    educator_profile_badges: [{ profile_id: 'tutor', badge: 'Top', deleted_at: null }],
    educator_availabilities: [
      {
        profile_id: 'tutor',
        org_id: ORG,
        class_types: ['one_on_one'],
        weekly_commitment: 4,
        availability: {},
        deleted_at: null,
      },
    ],
    staff_profiles: [
      {
        profile_id: 'staff',
        department: 'Ops',
        job_title: 'Lead',
        permissions_scope: 'elevated',
        weekly_availability: null,
        deleted_at: null,
      },
    ],
    staff_profile_specialties: [
      { profile_id: 'staff', specialty: 'Admissions', deleted_at: null },
    ],
  });
  Object.assign(db, {
    storage: {
      from: () => ({
        createSignedUrls,
        getPublicUrl: () => ({ data: { publicUrl: 'https://public.example.invalid/x' } }),
      }),
    },
  });
  (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
});

it('builds a parent’s view: account, profile, children, invites and personas', async () => {
  const view = await service.sidebarUser(
    { id: 'parent-user', email: 'auth@example.invalid' },
    'token',
    { accountId: 'parent-acct', profileId: 'parent' },
  );
  expect(view.accountVM).toMatchObject({
    ids: { id: 'parent-acct', orgId: ORG },
    contacts: {
      email: 'pat@example.invalid',
      phoneE164: '+15550001',
      preferredContactChannels: ['email', 'sms'],
    },
    access: {
      userRoles: [
        expect.objectContaining({ roleKey: 'guardian' }),
        expect.objectContaining({ roleKey: 'educator' }),
      ],
    },
  });
  expect(view.profileVM).toMatchObject({
    kind: 'guardian',
    ids: { id: 'parent', accountId: 'parent-acct' },
    profile: { displayName: 'Pat Morgan' },
    prefs: {
      timezone: 'Europe/London',
      notificationDefaults: { messages: { channels: ['email'], muted: null } },
      notificationScopedDefaults: [
        expect.objectContaining({ scopeKind: 'channel', mode: 'mentions' }),
      ],
    },
    presence: expect.objectContaining({
      state: expect.objectContaining({ text: 'Around' }),
    }),
    location: { city: 'Leeds', postalCode: 'LS1' },
    joinedDate: '2025-09-01',
    sessionNotesVisibility: 'shared',
    familyInvites: [
      expect.objectContaining({ id: 'inv-1', invitedEmail: 'co@example.invalid' }),
    ],
  });
  expect(view.profileVM.prefs.notificationScopedDefaults).toHaveLength(1);
  const children = (view.profileVM as { children: { items: unknown[]; total: number } })
    .children;
  expect(children.total).toBe(1);
  expect(children.items[0]).toMatchObject({
    kind: 'child',
    ids: { id: 'child' },
    profile: { displayName: 'Sam M.' },
    gradeLevel: 'grade_5',
    birthYear: 2014,
    schoolName: 'Hill School',
    location: { city: 'Leeds' },
  });
  expect(view.availablePersonas).toEqual([
    {
      profileId: 'parent',
      kind: 'guardian',
      label: 'Parent',
      displayName: 'Pat Morgan',
      isActive: true,
    },
  ]);
  expect(view.addablePersonas).toEqual([{ kind: 'educator', label: 'Tutor' }]);
  expect(list).toHaveBeenCalledWith('token', { orgId: ORG, profileId: 'parent' });
});

it('shows the child a parent is viewing as, with the parent’s own personas', async () => {
  const view = await service.sidebarUser({ id: 'parent-user' }, 'token', {
    accountId: 'parent-acct',
    profileId: 'child',
  });
  expect(view.profileVM).toMatchObject({
    kind: 'child',
    ids: { id: 'child' },
    gradeLevel: 'grade_5',
    interests: ['art'],
  });
  expect(view.availablePersonas.map((persona) => persona.isActive)).toEqual([false]);
});

it('builds a tutor’s view with their teaching details and a signed photo', async () => {
  mockPayAsked.mockResolvedValueOnce(false);
  const view = await service.sidebarUser({ id: 'tutor-user' }, 'token', {
    accountId: 'tutor-acct',
    profileId: 'tutor',
  });
  expect(view.accountVM.contacts.preferredContactChannels).toEqual(['email']);
  expect(view.accountVM.access).toBeUndefined();
  expect(view.profileVM).toMatchObject({
    kind: 'educator',
    headline: 'Maths tutor',
    payAsked: false,
    subjects: ['Math'],
    gradesSupported: ['grade_5'],
    certifications: [{ name: 'PGCE', year: 2019 }],
    identityVerificationStatus: 'verified',
    joinedDate: '2026-01-01T00:00:00.000Z',
    curriculumTags: [],
    badges: ['Top'],
    availability: { classTypes: ['one_on_one'], weeklyCommitment: 4, availability: {} },
    profile: {
      avatar: { source: 'upload', url: 'https://signed.example.invalid/me.jpg' },
    },
  });
});

it('builds a staff member’s view', async () => {
  const view = await service.sidebarUser({ id: 'staff-user' }, 'token', {
    accountId: 'staff-acct',
    profileId: 'staff',
  });
  expect(view.profileVM).toMatchObject({
    kind: 'staff',
    department: 'Ops',
    jobTitle: 'Lead',
    permissionsScope: 'elevated',
    specialties: ['Admissions'],
  });
});

it('only builds the caller’s own account, as themselves or a linked child', async () => {
  await expect(
    service.sidebarUser({ id: 'tutor-user' }, 'token', {
      accountId: 'parent-acct',
      profileId: 'parent',
    }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.sidebarUser({ id: 'parent-user' }, 'token', {
      accountId: 'parent-acct',
      profileId: 'stranger',
    }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.sidebarUser({ id: 'parent-user' }, 'token', {
      accountId: 'parent-acct',
      profileId: 'missing',
    }),
  ).rejects.toMatchObject({ status: 403 });
});
