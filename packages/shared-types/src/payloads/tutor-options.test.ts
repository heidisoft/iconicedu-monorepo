import { expect, it } from 'vitest';
import {
  BUILTIN_ROLE_PERMISSIONS,
  CUSTOM_ROLE_PERMISSION_KEYS,
  LEGACY_PERMISSION_ALIASES,
} from './org-access';
import {
  TUTOR_OPTIONS,
  TUTOR_OPTION_KEYS,
  describeTutorOptionSource,
  inheritedTutorOption,
  isTutorOptionKey,
  isTutorOptionScope,
  tutorOptionRuleAt,
  type TutorOptionRuleVM,
  tutorOptionTakesScope,
  EXTRA_LESSONS_DEFAULTS,
  parseExtraLessonsSettings,
  parseOfferClassesSettings,
  parseTutorOptionSettings,
  tutorOptionHasSettings,
} from './tutor-options';

it('lets Owner and Admin choose tutor options by default, and any role an organization chooses', () => {
  expect(BUILTIN_ROLE_PERMISSIONS.owner).toContain('tutors.options');
  expect(BUILTIN_ROLE_PERMISSIONS.admin).toContain('tutors.options');
  expect(BUILTIN_ROLE_PERMISSIONS.staff).not.toContain('tutors.options');
  expect(BUILTIN_ROLE_PERMISSIONS.educator).not.toContain('tutors.options');
  expect(CUSTOM_ROLE_PERMISSION_KEYS).toContain('tutors.options');
  expect(LEGACY_PERMISSION_ALIASES['users.manage']).not.toContain('tutors.options');
});

it('keeps what tutors could already do on, and new options off, until an academy changes them', () => {
  expect(TUTOR_OPTIONS.move_lessons.defaultEnabled).toBe(true);
  expect(TUTOR_OPTIONS.cancel_lessons.defaultEnabled).toBe(true);
  expect(TUTOR_OPTIONS.invite_families.defaultEnabled).toBe(false);
  expect(TUTOR_OPTIONS.extra_lessons.defaultEnabled).toBe(false);
  expect(TUTOR_OPTIONS.offer_classes.defaultEnabled).toBe(false);
  expect(TUTOR_OPTION_KEYS).toHaveLength(5);
});

it('parses new class offer settings and refuses unknown ones', () => {
  expect(parseOfferClassesSettings({ staffApproval: true })).toEqual({
    settings: { staffApproval: true },
    error: null,
  });
  expect(parseOfferClassesSettings({ staffApproval: 'yes' }).error).toBe(
    'Choose yes or no.',
  );
  expect(parseOfferClassesSettings({ weeklyLimit: 2 }).error).toBe(
    'Unknown setting: weeklyLimit.',
  );
  expect(tutorOptionHasSettings('offer_classes')).toBe(true);
  expect(tutorOptionHasSettings('move_lessons')).toBe(false);
  expect(parseTutorOptionSettings('extra_lessons', { weeklyLimit: 2 }).settings).toEqual({
    weeklyLimit: 2,
  });
});

it('sets invitations for the academy or a tutor, never a subject', () => {
  expect(tutorOptionTakesScope('invite_families', 'organization')).toBe(true);
  expect(tutorOptionTakesScope('invite_families', 'tutor')).toBe(true);
  expect(tutorOptionTakesScope('invite_families', 'subject')).toBe(false);
  expect(tutorOptionTakesScope('invite_families', 'tutor_subject')).toBe(false);
  expect(tutorOptionTakesScope('move_lessons', 'tutor_subject')).toBe(true);
});

it('recognises options and scopes', () => {
  expect(isTutorOptionKey('move_lessons')).toBe(true);
  expect(isTutorOptionKey('invite_families')).toBe(true);
  expect(isTutorOptionKey('extra_lessons')).toBe(true);
  expect(isTutorOptionKey('grade_homework')).toBe(false);
  expect(isTutorOptionScope('tutor_subject')).toBe(true);
  expect(isTutorOptionScope('classroom')).toBe(false);
});

it('says where a value comes from', () => {
  const name = (id: string) => (id === 's1' ? 'Maths' : undefined);
  expect(describeTutorOptionSource({ kind: 'default' })).toBe('Standard setting');
  expect(
    describeTutorOptionSource({ kind: 'rule', scope: 'subject', subjectId: 's1' }, name),
  ).toBe('From Maths');
  expect(
    describeTutorOptionSource(
      { kind: 'rule', scope: 'tutor_subject', subjectId: 's1' },
      name,
    ),
  ).toBe('Set for this tutor in Maths');
  expect(
    describeTutorOptionSource({ kind: 'rule', scope: 'organization', subjectId: null }),
  ).toBe('Academy default');
});

it('finds the rule at an exact scope only', () => {
  const rule = (
    scope: TutorOptionRuleVM['scope'],
    subjectId: string | null,
    tutorProfileId: string | null,
  ): TutorOptionRuleVM => ({
    id: `${scope}-${subjectId}-${tutorProfileId}`,
    option: 'move_lessons',
    scope,
    subjectId,
    tutorProfileId,
    enabled: false,
    settings: {},
    effectiveFrom: '2026-12-24T00:00:00.000Z',
  });
  const rules = [rule('subject', 's1', null), rule('tutor_subject', 's1', 't1')];
  expect(
    tutorOptionRuleAt(rules, 'move_lessons', 'subject', { subjectId: 's1' })?.id,
  ).toBe('subject-s1-null');
  expect(
    tutorOptionRuleAt(rules, 'move_lessons', 'subject', { subjectId: 's2' }),
  ).toBeUndefined();
  expect(
    tutorOptionRuleAt(rules, 'move_lessons', 'tutor', { tutorProfileId: 't1' }),
  ).toBeUndefined();
  expect(
    tutorOptionRuleAt(rules, 'cancel_lessons', 'subject', { subjectId: 's1' }),
  ).toBeUndefined();
});

it('says what a scope inherits from the wider ones', () => {
  const at = (
    scope: TutorOptionRuleVM['scope'],
    enabled: boolean,
    ids: { subjectId?: string; tutorProfileId?: string } = {},
  ): TutorOptionRuleVM => ({
    id: scope,
    option: 'cancel_lessons',
    scope,
    subjectId: ids.subjectId ?? null,
    tutorProfileId: ids.tutorProfileId ?? null,
    enabled,
    settings: {},
    effectiveFrom: '2026-12-24T00:00:00.000Z',
  });
  const ids = { subjectId: 's1', tutorProfileId: 't1' };
  expect(inheritedTutorOption([], 'cancel_lessons', 'organization')).toEqual({
    enabled: true,
    source: { kind: 'default' },
  });
  const rules = [at('organization', false), at('subject', true, { subjectId: 's1' })];
  expect(inheritedTutorOption(rules, 'cancel_lessons', 'subject', ids).enabled).toBe(
    false,
  );
  expect(inheritedTutorOption(rules, 'cancel_lessons', 'tutor_subject', ids)).toEqual({
    enabled: true,
    source: { kind: 'rule', scope: 'subject', subjectId: 's1' },
  });
  const withTutor = [...rules, at('tutor', false, { tutorProfileId: 't1' })];
  expect(
    inheritedTutorOption(withTutor, 'cancel_lessons', 'tutor_subject', ids).source,
  ).toEqual({ kind: 'rule', scope: 'tutor', subjectId: null });
  expect(inheritedTutorOption(withTutor, 'cancel_lessons', 'tutor', ids).enabled).toBe(
    false,
  );
});

it('checks extra lessons settings, keeping only what a rule sets', () => {
  expect(parseExtraLessonsSettings({ weeklyLimit: 3 })).toEqual({
    settings: { weeklyLimit: 3 },
    error: null,
  });
  expect(parseExtraLessonsSettings(undefined)).toEqual({ settings: {}, error: null });
  expect(parseExtraLessonsSettings({ weeklyLimit: 11 }).error).toMatch(/1 to 10/);
  expect(parseExtraLessonsSettings({ lookAheadDays: 2.5 }).error).toMatch(/7 to 90/);
  expect(parseExtraLessonsSettings({ staffApproval: 'yes' }).error).toBe(
    'Choose yes or no.',
  );
  expect(parseExtraLessonsSettings({ colour: 'red' }).error).toMatch(/Unknown/);
  expect(parseExtraLessonsSettings([]).error).toMatch(/object/);
  expect(EXTRA_LESSONS_DEFAULTS).toEqual({
    weeklyLimit: 5,
    lookAheadDays: 60,
    staffApproval: false,
    payAfterUpfront: false,
  });
});
