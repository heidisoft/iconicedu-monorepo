/**
 * Tutor options (ADR-032): what tutors may do themselves, switched on by the academy for
 * everyone, a subject, a tutor, or a tutor in one subject. The most specific rule wins;
 * with no rule, the option's default applies.
 */

export const TUTOR_OPTION_KEYS = [
  'move_lessons',
  'cancel_lessons',
  'invite_families',
  'extra_lessons',
  'offer_classes',
] as const;
export type TutorOptionKey = (typeof TUTOR_OPTION_KEYS)[number];

/** Most specific first. */
export const TUTOR_OPTION_SCOPES = [
  'tutor_subject',
  'tutor',
  'subject',
  'organization',
] as const;
export type TutorOptionScope = (typeof TUTOR_OPTION_SCOPES)[number];

export const TUTOR_OPTIONS: Record<
  TutorOptionKey,
  {
    label: string;
    description: string;
    defaultEnabled: boolean;
    /** False when the option is about the tutor, not a subject: only academy and tutor rules apply. */
    bySubject: boolean;
  }
> = {
  // Tutors could always move and cancel their lessons, so both stay on until an
  // academy says otherwise.
  move_lessons: {
    label: 'Move lessons',
    description:
      'Move one lesson to another time. The family is told and can cancel free or pick another time.',
    defaultEnabled: true,
    bySubject: true,
  },
  cancel_lessons: {
    label: 'Cancel lessons',
    description:
      'Cancel one lesson. The family isn’t charged and the tutor isn’t paid for it.',
    defaultEnabled: true,
    bySubject: true,
  },
  // New: off until an academy turns it on. An invitation is to the tutor, whatever
  // the subject, so it is set for the academy or a tutor only.
  invite_families: {
    label: 'Invite families',
    description:
      'Share their own link. A new family signs up and books a weekly time with this tutor.',
    defaultEnabled: false,
    bySubject: false,
  },
  // New: off until an academy turns it on. Set by subject too, since exam weeks differ.
  extra_lessons: {
    label: 'Propose extra lessons',
    description:
      'Offer a family more lessons on a weekly class. The family accepts, and pays first when needed, before they’re booked.',
    defaultEnabled: false,
    bySubject: true,
  },
  // New: off until an academy turns it on (ADR-032 §7). By subject, like extra lessons.
  offer_classes: {
    label: 'Offer new classes',
    description:
      'Offer a weekly class to a family they teach, for a brother or sister. The family adds the child and books it.',
    defaultEnabled: false,
    bySubject: true,
  },
};

/** Options that have settings, besides the switch. */
export const TUTOR_OPTIONS_WITH_SETTINGS = ['extra_lessons', 'offer_classes'] as const;
export type TutorOptionWithSettings = (typeof TUTOR_OPTIONS_WITH_SETTINGS)[number];

export function tutorOptionHasSettings(
  option: TutorOptionKey,
): option is TutorOptionWithSettings {
  return (TUTOR_OPTIONS_WITH_SETTINGS as readonly string[]).includes(option);
}

/**
 * Settings of `extra_lessons` (ADR-032 §3). Each setting comes from the most specific
 * rule that sets it, else the standard value below, so the academy sets them once and a
 * narrower rule only overrides what differs.
 */
export interface ExtraLessonsSettings {
  /** Most extra lessons a tutor may add for one learner in a week (Monday to Sunday). */
  weeklyLimit: number;
  /** How far ahead a proposed lesson may be. */
  lookAheadDays: number;
  /** Staff approve a proposal before the family is asked. */
  staffApproval: boolean;
  /** Pay-after classes: the family pays when accepting, as credit (DEC-03). */
  payAfterUpfront: boolean;
}

export const EXTRA_LESSONS_DEFAULTS: ExtraLessonsSettings = {
  weeklyLimit: 5,
  lookAheadDays: 60,
  staffApproval: false,
  payAfterUpfront: false,
};

export const EXTRA_LESSONS_BOUNDS = {
  weeklyLimit: { min: 1, max: 10 },
  lookAheadDays: { min: 7, max: 90 },
} as const;

/**
 * The settings a rule sets, keeping only valid values, or why one is invalid. Missing
 * keys are fine: a wider rule or the standard value supplies them.
 */
export function parseExtraLessonsSettings(value: unknown): {
  settings: Partial<ExtraLessonsSettings>;
  error: string | null;
} {
  if (value == null) return { settings: {}, error: null };
  if (typeof value !== 'object' || Array.isArray(value))
    return { settings: {}, error: 'Settings must be an object.' };
  const raw = value as Record<string, unknown>;
  const settings: Partial<ExtraLessonsSettings> = {};
  for (const key of ['weeklyLimit', 'lookAheadDays'] as const) {
    if (raw[key] === undefined) continue;
    const { min, max } = EXTRA_LESSONS_BOUNDS[key];
    const number = raw[key];
    if (
      typeof number !== 'number' ||
      !Number.isInteger(number) ||
      number < min ||
      number > max
    )
      return {
        settings: {},
        error:
          key === 'weeklyLimit'
            ? `Lessons a week must be a whole number from ${min} to ${max}.`
            : `Days ahead must be a whole number from ${min} to ${max}.`,
      };
    settings[key] = number;
  }
  for (const key of ['staffApproval', 'payAfterUpfront'] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'boolean')
      return { settings: {}, error: 'Choose yes or no.' };
    settings[key] = raw[key];
  }
  const unknown = Object.keys(raw).find((key) => !(key in EXTRA_LESSONS_DEFAULTS));
  if (unknown) return { settings: {}, error: `Unknown setting: ${unknown}.` };
  return { settings, error: null };
}

/** Settings of `offer_classes` (ADR-032 §7). */
export interface OfferClassesSettings {
  /** Staff approve an offer before the family is asked. */
  staffApproval: boolean;
}

export const OFFER_CLASSES_DEFAULTS: OfferClassesSettings = {
  staffApproval: false,
};

/** Like `parseExtraLessonsSettings`, for `offer_classes`. */
export function parseOfferClassesSettings(value: unknown): {
  settings: Partial<OfferClassesSettings>;
  error: string | null;
} {
  if (value == null) return { settings: {}, error: null };
  if (typeof value !== 'object' || Array.isArray(value))
    return { settings: {}, error: 'Settings must be an object.' };
  const raw = value as Record<string, unknown>;
  const settings: Partial<OfferClassesSettings> = {};
  if (raw.staffApproval !== undefined) {
    if (typeof raw.staffApproval !== 'boolean')
      return { settings: {}, error: 'Choose yes or no.' };
    settings.staffApproval = raw.staffApproval;
  }
  const unknown = Object.keys(raw).find((key) => !(key in OFFER_CLASSES_DEFAULTS));
  if (unknown) return { settings: {}, error: `Unknown setting: ${unknown}.` };
  return { settings, error: null };
}

/** Parses the settings of any option that has them. */
export function parseTutorOptionSettings(
  option: TutorOptionWithSettings,
  value: unknown,
): { settings: Record<string, unknown>; error: string | null } {
  return option === 'extra_lessons'
    ? parseExtraLessonsSettings(value)
    : parseOfferClassesSettings(value);
}

/** Whether an option can have a rule at a scope. */
export function tutorOptionTakesScope(option: TutorOptionKey, scope: TutorOptionScope) {
  return TUTOR_OPTIONS[option].bySubject || scope === 'organization' || scope === 'tutor';
}

export const TUTOR_OPTION_SCOPE_LABELS: Record<TutorOptionScope, string> = {
  organization: 'Academy default',
  subject: 'Subject',
  tutor: 'Tutor',
  tutor_subject: 'Tutor in a subject',
};

export function isTutorOptionKey(value: unknown): value is TutorOptionKey {
  return (
    typeof value === 'string' && (TUTOR_OPTION_KEYS as readonly string[]).includes(value)
  );
}

export function isTutorOptionScope(value: unknown): value is TutorOptionScope {
  return (
    typeof value === 'string' &&
    (TUTOR_OPTION_SCOPES as readonly string[]).includes(value)
  );
}

/** A rule in effect at one scope. */
export type TutorOptionRuleVM = {
  id: string;
  option: TutorOptionKey;
  scope: TutorOptionScope;
  subjectId: string | null;
  tutorProfileId: string | null;
  enabled: boolean;
  /** What this rule sets, for options with settings; empty otherwise. */
  settings: Record<string, unknown>;
  /** ISO time. */
  effectiveFrom: string;
};

/** Where a resolved value comes from. */
export type TutorOptionSource =
  | { kind: 'default' }
  | { kind: 'rule'; scope: TutorOptionScope; subjectId: string | null };

/** What an option is for one tutor, in one subject or across all of them. */
export type TutorOptionValueVM = {
  option: TutorOptionKey;
  enabled: boolean;
  source: TutorOptionSource;
};

export type TutorOptionSubjectVM = { id: string; name: string };

/** Settings → Tutor options: the academy default and each subject. */
export type TutorOptionsOrgVM = {
  subjects: TutorOptionSubjectVM[];
  /** Rules in effect at the organization and subject scopes. */
  rules: TutorOptionRuleVM[];
  /** Extra lessons settings for every tutor: the academy's, else the standard values. */
  extraLessons: ExtraLessonsSettings;
  /** New class offer settings for every tutor: the academy's, else the standard values. */
  offerClasses: OfferClassesSettings;
  canEdit: boolean;
};

/** A tutor's admin page: their own rules and what each option comes to in each subject. */
export type TutorOptionsTutorVM = {
  tutorProfileId: string;
  subjects: TutorOptionSubjectVM[];
  /** Rules in effect at every scope that reaches this tutor. */
  rules: TutorOptionRuleVM[];
  /** Without a subject: organization and tutor rules only. */
  overall: TutorOptionValueVM[];
  bySubject: Array<{ subjectId: string; values: TutorOptionValueVM[] }>;
  canEdit: boolean;
};

/**
 * Sets one scope's rule. `enabled: null` clears it, so the next wider scope decides.
 * The scope's ids: none for the organization, `subjectId` for a subject,
 * `tutorProfileId` for a tutor, both for a tutor in a subject.
 */
export type SetTutorOptionRulePayload = {
  orgId: string;
  option: TutorOptionKey;
  scope: TutorOptionScope;
  subjectId?: string | null;
  tutorProfileId?: string | null;
  /** Omitted keeps the scope's current switch (to save settings alone). */
  enabled?: boolean | null;
  /** Options with settings only. Omitted keeps the scope's current settings. */
  settings?: Record<string, unknown>;
};

/** Says, in a few words, where a value comes from. */
export function describeTutorOptionSource(
  source: TutorOptionSource,
  subjectName?: (subjectId: string) => string | undefined,
): string {
  if (source.kind === 'default') return 'Standard setting';
  switch (source.scope) {
    case 'organization':
      return 'Academy default';
    case 'subject':
      return `From ${(source.subjectId && subjectName?.(source.subjectId)) || 'the subject'}`;
    case 'tutor':
      return 'Set for this tutor';
    case 'tutor_subject':
      return `Set for this tutor in ${(source.subjectId && subjectName?.(source.subjectId)) || 'the subject'}`;
  }
}

/** The rule that matches a scope exactly, if any. */
export function tutorOptionRuleAt(
  rules: readonly TutorOptionRuleVM[],
  option: TutorOptionKey,
  scope: TutorOptionScope,
  ids: { subjectId?: string | null; tutorProfileId?: string | null } = {},
): TutorOptionRuleVM | undefined {
  return rules.find(
    (rule) =>
      rule.option === option &&
      rule.scope === scope &&
      (rule.subjectId ?? null) === (ids.subjectId ?? null) &&
      (rule.tutorProfileId ?? null) === (ids.tutorProfileId ?? null),
  );
}

/**
 * What a scope would be if it had no rule of its own: the next wider scope's rule, or
 * the standard setting. A tutor in a subject falls back to the tutor, then the subject,
 * then the academy; a tutor and a subject fall back to the academy.
 */
export function inheritedTutorOption(
  rules: readonly TutorOptionRuleVM[],
  option: TutorOptionKey,
  scope: TutorOptionScope,
  ids: { subjectId?: string | null; tutorProfileId?: string | null } = {},
): { enabled: boolean; source: TutorOptionSource } {
  const wider: Array<
    [TutorOptionScope, { subjectId?: string | null; tutorProfileId?: string | null }]
  > =
    scope === 'tutor_subject'
      ? [
          ['tutor', { tutorProfileId: ids.tutorProfileId }],
          ['subject', { subjectId: ids.subjectId }],
          ['organization', {}],
        ]
      : scope === 'organization'
        ? []
        : [['organization', {}]];
  for (const [widerScope, widerIds] of wider) {
    const rule = tutorOptionRuleAt(rules, option, widerScope, widerIds);
    if (rule)
      return {
        enabled: rule.enabled,
        source: { kind: 'rule', scope: widerScope, subjectId: rule.subjectId },
      };
  }
  return { enabled: TUTOR_OPTIONS[option].defaultEnabled, source: { kind: 'default' } };
}
