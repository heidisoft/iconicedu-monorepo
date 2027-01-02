import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { ProfileSelfServiceService } from './profile-self-service.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * Ported from the web sidebar's save handlers (`sidebar-shell.tsx`, ADR-038
 * phase 3b). They write with the caller's session, so row-level security still
 * decides who may change what; these specs pin which rows change.
 */
let session: FakeSupabase;
const service = new ProfileSelfServiceService();
const ORG = 'org-1';
const ME = 'me';

beforeEach(() => {
  session = createFakeSupabase({
    profiles: [
      { id: ME, org_id: ORG, display_name: 'Old', first_name: 'O', last_name: 'L' },
      { id: 'twin', org_id: 'org-2', display_name: 'Twin' },
    ],
    accounts: [
      {
        id: 'acct',
        org_id: ORG,
        phone_e164: null,
        phone_verified: true,
        onboarding_completed_at: null,
      },
    ],
    staff_profiles: [],
    staff_profile_specialties: [
      { org_id: ORG, profile_id: ME, specialty: 'Old' },
      { org_id: ORG, profile_id: 'other', specialty: 'Keep' },
    ],
    child_profiles: [],
    child_profile_grade_level: [],
    educator_profiles: [],
    educator_profile_subjects: [{ org_id: ORG, profile_id: ME, subject: 'Old' }],
    educator_profile_grade_levels: [],
    educator_profile_curriculum_tags: [],
    educator_profile_badges: [{ org_id: ORG, profile_id: 'other', badge: 'Keep' }],
  });
  (createSupabaseSessionClient as jest.Mock).mockReturnValue(session);
});

it('saves names and bio on the profile in that organization only', async () => {
  await service.saveBasics('token', ME, {
    orgId: ORG,
    displayName: null,
    firstName: 'Ada',
    lastName: 'Lovelace',
    bio: 'Hi',
  });
  expect(session.tables.profiles![0]).toMatchObject({
    display_name: null,
    first_name: 'Ada',
    last_name: 'Lovelace',
    bio: 'Hi',
  });
  await service.saveBasics('token', 'twin', {
    orgId: ORG,
    displayName: 'X',
    firstName: 'X',
    lastName: 'X',
  });
  expect(session.tables.profiles![1]).toMatchObject({ display_name: 'Twin' });
});

it('saves only the preferences that were sent', async () => {
  await service.savePreferences('token', ME, {
    orgId: ORG,
    timezone: 'Asia/Colombo',
    languagesSpoken: ['English'],
  });
  expect(session.tables.profiles![0]).toMatchObject({
    timezone: 'Asia/Colombo',
    languages_spoken: ['English'],
  });
  expect(session.tables.profiles![0]).not.toHaveProperty('locale');
  await service.savePreferences('token', ME, { orgId: ORG, themeKey: 'rose' });
  expect(session.tables.profiles![0]).toMatchObject({ ui_theme_key: 'rose' });
});

it('sets an uploaded photo inside the profile’s own folder, or goes back to the seed', async () => {
  const set = await service.setAvatar('token', ME, {
    orgId: ORG,
    path: `${ORG}/avatars/${ME}/photo.jpg`,
  });
  expect(session.tables.profiles![0]).toMatchObject({
    avatar_source: 'upload',
    avatar_url: `${ORG}/avatars/${ME}/photo.jpg`,
    avatar_updated_at: set.updatedAt,
  });
  await expect(
    service.setAvatar('token', ME, {
      orgId: ORG,
      path: `${ORG}/avatars/someone/photo.jpg`,
    }),
  ).rejects.toThrow('Invalid profile photo.');
  await expect(
    service.setAvatar('token', ME, { orgId: ORG, path: `${ORG}/avatars/${ME}/../x.jpg` }),
  ).rejects.toThrow('Invalid profile photo.');

  await service.setAvatar('token', ME, { orgId: ORG, path: null });
  expect(session.tables.profiles![0]).toMatchObject({
    avatar_source: 'seed',
    avatar_url: null,
  });
});

it('saves staff details and replaces specialties, trimmed and without repeats', async () => {
  await service.saveStaffDetails('token', ME, {
    profileId: ME,
    orgId: ORG,
    department: 'Ops',
    jobTitle: null,
    specialties: [' Billing ', 'Billing', '', 'Support'],
  });
  expect(session.tables.staff_profiles).toEqual([
    expect.objectContaining({
      profile_id: ME,
      org_id: ORG,
      department: 'Ops',
      job_title: null,
      weekly_availability: null,
    }),
  ]);
  expect(session.tables.staff_profile_specialties!.map((row) => row.specialty)).toEqual([
    'Keep',
    'Billing',
    'Support',
  ]);
});

it('saves student details with their grade, and needs a grade', async () => {
  await service.saveChildDetails('token', ME, {
    profileId: ME,
    orgId: ORG,
    gradeId: 'grade_5',
    gradeLabel: 'Grade 5',
    birthYear: 2015,
    interests: ['Space'],
  });
  expect(session.tables.child_profiles).toEqual([
    expect.objectContaining({
      profile_id: ME,
      birth_year: 2015,
      interests: ['Space'],
      strengths: [],
      school_name: null,
    }),
  ]);
  expect(session.tables.child_profile_grade_level).toEqual([
    expect.objectContaining({
      profile_id: ME,
      grade_id: 'grade_5',
      grade_label: 'Grade 5',
    }),
  ]);
  await expect(
    service.saveChildDetails('token', ME, { profileId: ME, orgId: ORG }),
  ).rejects.toThrow('Grade level is required.');
});

it('saves tutor details and replaces each list', async () => {
  await service.saveEducatorDetails('token', ME, {
    profileId: ME,
    orgId: ORG,
    headline: 'Maths tutor',
    subjects: ['Maths', ' Maths '],
    gradeLevels: [
      { gradeId: 'grade_5', gradeLabel: 'Grade 5' },
      { gradeId: 'grade_5', gradeLabel: 'Five' },
    ],
    certifications: ['PGCE'],
    badges: ['Patient'],
    curriculumTags: [],
    ageGroups: ['8-11'],
  });
  expect(session.tables.educator_profiles).toEqual([
    expect.objectContaining({
      profile_id: ME,
      headline: 'Maths tutor',
      certifications: [{ name: 'PGCE' }],
      age_groups_comfortable_with: ['8-11'],
      featured_video_intro_url: null,
    }),
  ]);
  expect(session.tables.educator_profile_subjects!.map((row) => row.subject)).toEqual([
    'Maths',
  ]);
  expect(session.tables.educator_profile_grade_levels).toEqual([
    expect.objectContaining({ grade_id: 'grade_5', grade_label: 'Five' }),
  ]);
  expect(session.tables.educator_profile_badges!.map((row) => row.badge)).toEqual([
    'Keep',
    'Patient',
  ]);
  expect(session.tables.educator_profile_curriculum_tags).toEqual([]);
});

it('saves contact numbers and channels, never the verified flags', async () => {
  await service.saveContacts('token', 'acct', {
    orgId: ORG,
    phoneE164: '+94770000000',
    preferredContactChannels: ['email', 'carrier-pigeon', 'whatsapp'],
    // A client can't mark a number as verified.
    phoneVerified: false,
  } as never);
  expect(session.tables.accounts![0]).toMatchObject({
    phone_e164: '+94770000000',
    preferred_contact_channels: ['email', 'whatsapp'],
    phone_verified: true,
  });
});

it('reports a refused write', async () => {
  session.failNextWrite('profiles', { message: 'permission denied', code: '42501' });
  await expect(
    service.saveBasics('token', ME, {
      orgId: ORG,
      displayName: 'A',
      firstName: 'A',
      lastName: 'B',
    }),
  ).rejects.toThrow('You do not have permission to change this profile.');
});

describe('mobile onboarding steps (ADR-038 3c, moved from mobile)', () => {
  it('saves a student’s birth year and replaces their grade, leaving other details', async () => {
    session.tables.child_profiles!.push({
      profile_id: ME,
      org_id: ORG,
      birth_year: 2010,
      interests: ['art'],
    });
    session.tables.child_profile_grade_level!.push({
      profile_id: ME,
      org_id: ORG,
      grade_id: 'grade_1',
    });
    await service.saveOnboardingStudent('token', ME, {
      orgId: ORG,
      birthYear: 2014,
      gradeLevel: 'grade_5',
    });
    expect(session.tables.child_profiles).toEqual([
      expect.objectContaining({ profile_id: ME, birth_year: 2014, interests: ['art'] }),
    ]);
    expect(session.tables.child_profile_grade_level).toEqual([
      expect.objectContaining({ profile_id: ME, org_id: ORG, grade_id: 'grade_5' }),
    ]);
  });

  it('keeps the grade when none is chosen', async () => {
    session.tables.child_profile_grade_level!.push({
      profile_id: ME,
      org_id: ORG,
      grade_id: 'grade_1',
    });
    await service.saveOnboardingStudent('token', ME, {
      orgId: ORG,
      birthYear: null,
      gradeLevel: null,
    });
    expect(session.tables.child_profile_grade_level).toEqual([
      expect.objectContaining({ grade_id: 'grade_1' }),
    ]);
  });

  it('replaces a tutor’s subjects and grades only', async () => {
    await service.saveOnboardingTeaching('token', ME, {
      orgId: ORG,
      subjects: ['Math', ' Math ', 'Science'],
      gradeLevels: ['grade_5'],
    });
    expect(session.tables.educator_profile_subjects!.map((row) => row.subject)).toEqual([
      'Math',
      'Science',
    ]);
    expect(session.tables.educator_profile_grade_levels).toEqual([
      expect.objectContaining({ org_id: ORG, profile_id: ME, grade_id: 'grade_5' }),
    ]);
    expect(session.tables.educator_profile_badges).toHaveLength(1);
  });

  it('saves a tutor’s availability, one row per profile', async () => {
    session.tables.educator_availabilities = [];
    const availability = { mon: [{ start: '09:00', end: '12:00' }] };
    await service.saveEducatorAvailability('token', ME, {
      orgId: ORG,
      classTypes: ['one_on_one'],
      weeklyCommitment: 5,
      availability,
    });
    await expect(
      service.saveEducatorAvailability('token', ME, {
        orgId: ORG,
        classTypes: ['group'],
        weeklyCommitment: 3,
        availability,
      }),
    ).resolves.toEqual({ classTypes: ['group'], weeklyCommitment: 3, availability });
    expect(session.tables.educator_availabilities).toEqual([
      expect.objectContaining({
        profile_id: ME,
        org_id: ORG,
        class_types: ['group'],
        weekly_commitment: 3,
        availability,
      }),
    ]);
  });

  it('marks onboarding complete once, never moving the date', async () => {
    await service.completeOnboarding('token', 'acct');
    const first = session.tables.accounts![0].onboarding_completed_at;
    expect(first).toEqual(expect.any(String));
    session.tables.accounts![0].onboarding_completed_at = '2020-01-01T00:00:00.000Z';
    await service.completeOnboarding('token', 'acct');
    expect(session.tables.accounts![0].onboarding_completed_at).toBe(
      '2020-01-01T00:00:00.000Z',
    );
  });

  it('requires the workspace', async () => {
    await expect(
      service.saveOnboardingTeaching('token', ME, {
        orgId: '',
        subjects: [],
        gradeLevels: [],
      }),
    ).rejects.toThrow('orgId is required');
  });
});
