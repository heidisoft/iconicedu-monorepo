/**
 * Tutor options (ADR-032): what tutors may do themselves, switched on by the academy for
 * everyone, a subject, a tutor, or a tutor in one subject. The most specific rule wins;
 * with no rule, the option's default applies.
 */

/**
 * Options in use. The database also accepts `extra_lessons`, which is added here
 * when its phase is built.
 */
export const TUTOR_OPTION_KEYS = [
  'move_lessons',
  'cancel_lessons',
  'invite_families',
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
};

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
  enabled: boolean | null;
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
