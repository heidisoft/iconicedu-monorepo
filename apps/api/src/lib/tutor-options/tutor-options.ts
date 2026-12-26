import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  EXTRA_LESSONS_DEFAULTS,
  OFFER_CLASSES_DEFAULTS,
  TUTOR_OPTIONS,
  parseExtraLessonsSettings,
  parseOfferClassesSettings,
  type ExtraLessonsSettings,
  type OfferClassesSettings,
  isTutorOptionKey,
  isTutorOptionScope,
  type TutorOptionKey,
  type TutorOptionRuleVM,
  type TutorOptionScope,
  type TutorOptionSubjectVM,
  type TutorOptionValueVM,
} from '@iconicedu/shared-types';
import {
  RULE_SCOPE_ORDER,
  latestRuleOn,
  mostSpecificRule,
  ruleMatchesTarget,
} from '@iconicedu/api/lib/scope-rules/most-specific-rule';

/**
 * ADR-032: what tutors may do themselves. Rules are read here and resolved with the
 * same "most specific scope wins" rule as automatic offers. Every route a tutor option
 * covers calls `requireTutorOption` before it changes anything.
 */

type RawDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export interface TutorOptionRow {
  id: string;
  option: TutorOptionKey;
  scope: TutorOptionScope;
  subjectId: string | null;
  tutorProfileId: string | null;
  /** null clears the scope, so the next wider one decides. */
  enabled: boolean | null;
  /** What the rule sets, for options with settings. */
  settings: Record<string, unknown>;
  /** ISO time. */
  effectiveFrom: string;
}

export interface TutorOptionTarget {
  tutorProfileId: string;
  /** The subject the change is in; null for a choice that isn't about one subject. */
  subjectId: string | null;
}

/**
 * Rules that can reach one tutor (organization, subject, and their own), or every
 * tutor's when `tutorProfileId` is omitted. Options not in use yet are left out.
 */
export async function readTutorOptionRows(
  db: RawDb,
  orgId: string,
  tutorProfileId?: string,
): Promise<TutorOptionRow[]> {
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      option: string;
      scope: string;
      subjectId: string | null;
      tutorProfileId: string | null;
      enabled: boolean | null;
      settings: Record<string, unknown> | null;
      effectiveFrom: Date;
    }>
  >`
    select rule.id, rule.option, rule.scope, rule.subject_id as "subjectId",
           rule.tutor_profile_id as "tutorProfileId", rule.enabled, rule.settings,
           rule.effective_from as "effectiveFrom"
      from public.tutor_option_rules rule
     where rule.org_id = ${orgId}::uuid
       and (${tutorProfileId ?? null}::uuid is null
            or rule.tutor_profile_id is null
            or rule.tutor_profile_id = ${tutorProfileId ?? null}::uuid)
  `;
  return rows.flatMap((row) =>
    isTutorOptionKey(row.option) && isTutorOptionScope(row.scope)
      ? [
          {
            id: row.id,
            option: row.option,
            scope: row.scope,
            subjectId: row.subjectId,
            tutorProfileId: row.tutorProfileId,
            enabled: row.enabled,
            settings: row.settings ?? {},
            effectiveFrom: row.effectiveFrom.toISOString(),
          },
        ]
      : [],
  );
}

/** What one option is for a tutor, and where that comes from. */
export function resolveTutorOption(
  rows: readonly TutorOptionRow[],
  option: TutorOptionKey,
  target: TutorOptionTarget,
  at: Date,
): TutorOptionValueVM {
  const rule = mostSpecificRule(
    rows.filter((row) => row.option === option),
    target,
    at.toISOString(),
    (row) => row.enabled === null,
  );
  if (!rule)
    return {
      option,
      enabled: TUTOR_OPTIONS[option].defaultEnabled,
      source: { kind: 'default' },
    };
  return {
    option,
    enabled: rule.enabled === true,
    source: { kind: 'rule', scope: rule.scope, subjectId: rule.subjectId },
  };
}

/**
 * The rules in effect now, one per scope and option, leaving out cleared ones. These
 * are what the settings screens show and change.
 */
export function rulesInEffect(
  rows: readonly TutorOptionRow[],
  at: Date,
  include: (row: TutorOptionRow) => boolean = () => true,
): TutorOptionRuleVM[] {
  const groups = new Map<string, TutorOptionRow[]>();
  for (const row of rows) {
    if (!include(row)) continue;
    const key = [
      row.option,
      row.scope,
      row.subjectId ?? '',
      row.tutorProfileId ?? '',
    ].join('|');
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const iso = at.toISOString();
  return [...groups.values()].flatMap((group) => {
    const rule = latestRuleOn(group, iso);
    return rule && rule.enabled !== null
      ? [
          {
            id: rule.id,
            option: rule.option,
            scope: rule.scope,
            subjectId: rule.subjectId,
            tutorProfileId: rule.tutorProfileId,
            enabled: rule.enabled,
            settings: rule.settings,
            effectiveFrom: rule.effectiveFrom,
          },
        ]
      : [];
  });
}

/** The latest rule at exactly one scope, cleared ones included; null when there is none. */
export function latestRuleAtScope(
  rows: readonly TutorOptionRow[],
  option: TutorOptionKey,
  scope: TutorOptionScope,
  ids: { subjectId: string | null; tutorProfileId: string | null },
  at: Date,
): TutorOptionRow | null {
  return latestRuleOn(
    rows.filter(
      (row) =>
        row.option === option &&
        row.scope === scope &&
        row.subjectId === ids.subjectId &&
        row.tutorProfileId === ids.tutorProfileId,
    ),
    at.toISOString(),
  );
}

/**
 * Extra lessons settings for a tutor in a subject: each setting from the most specific
 * scope whose latest rule sets it, whether or not that rule switches the option, else
 * the standard value. Without a subject (`subjectId: null`), subject scopes are skipped.
 */
export function resolveExtraLessonsSettings(
  rows: readonly TutorOptionRow[],
  target: TutorOptionTarget,
  at: Date,
): ExtraLessonsSettings {
  return {
    ...EXTRA_LESSONS_DEFAULTS,
    ...resolveSettings(rows, 'extra_lessons', parseExtraLessonsSettings, target, at),
  };
}

/** New class offer settings for a tutor in a subject, resolved like extra lessons. */
export function resolveOfferClassesSettings(
  rows: readonly TutorOptionRow[],
  target: TutorOptionTarget,
  at: Date,
): OfferClassesSettings {
  return {
    ...OFFER_CLASSES_DEFAULTS,
    ...resolveSettings(rows, 'offer_classes', parseOfferClassesSettings, target, at),
  };
}

function resolveSettings<T extends object>(
  rows: readonly TutorOptionRow[],
  option: TutorOptionKey,
  parse: (value: unknown) => { settings: Partial<T> },
  target: TutorOptionTarget,
  at: Date,
): Partial<T> {
  const resolved: Record<string, unknown> = {};
  const iso = at.toISOString();
  for (const scope of RULE_SCOPE_ORDER) {
    const rule = latestRuleOn(
      rows.filter(
        (row) =>
          row.option === option && row.scope === scope && ruleMatchesTarget(row, target),
      ),
      iso,
    );
    if (!rule) continue;
    for (const [key, value] of Object.entries(parse(rule.settings).settings))
      if (!(key in resolved)) resolved[key] = value;
  }
  return resolved as Partial<T>;
}

/** Whether a rule could ever apply to this tutor. */
export function ruleReachesTutor(row: TutorOptionRow, tutorProfileId: string) {
  return row.tutorProfileId === null || row.tutorProfileId === tutorProfileId;
}

export const TUTOR_OPTION_REFUSALS: Record<TutorOptionKey, string> = {
  move_lessons:
    'Your academy hasn’t turned on moving lessons for you. Ask the academy to move it.',
  cancel_lessons:
    'Your academy hasn’t turned on cancelling lessons for you. Ask the academy to cancel it.',
  invite_families:
    'Your academy hasn’t turned on invitations for you. Ask them if you’d like to invite families yourself.',
  extra_lessons:
    'Your academy hasn’t turned on extra lessons for this class. Ask them if you’d like to propose some.',
  offer_classes:
    'Your academy hasn’t turned on new class offers for this subject. Ask them if you’d like to offer one.',
};

/** Refuses with 403 when the option is off for this tutor in this subject. */
export async function requireTutorOption(
  db: RawDb,
  orgId: string,
  target: TutorOptionTarget,
  option: TutorOptionKey,
  now: Date = new Date(),
) {
  const rows = await readTutorOptionRows(db, orgId, target.tutorProfileId);
  if (!resolveTutorOption(rows, option, target, now).enabled)
    throw new ForbiddenException(TUTOR_OPTION_REFUSALS[option]);
}

/** Subjects a tutor teaches: their rates, their classes, and their profile's subjects. */
export function readTutorSubjects(db: RawDb, orgId: string, tutorProfileId: string) {
  return db.$queryRaw<TutorOptionSubjectVM[]>`
    select subject.id, subject.subject as name
      from public.org_subject_catalog subject
     where subject.org_id = ${orgId}::uuid and subject.deleted_at is null
       and (
         exists (select 1 from public.tutoring_pricing_settings rate
                  where rate.org_id = subject.org_id and rate.subject_id = subject.id
                    and rate.kind = 'tutor_rate'
                    and rate.tutor_profile_id = ${tutorProfileId}::uuid)
         or exists (select 1 from public.tutoring_enrollments enrollment
                     where enrollment.org_id = subject.org_id
                       and enrollment.subject_id = subject.id
                       and enrollment.tutor_profile_id = ${tutorProfileId}::uuid)
         or exists (select 1 from public.educator_profile_subjects taught
                     where taught.org_id = subject.org_id
                       and taught.profile_id = ${tutorProfileId}::uuid
                       and taught.deleted_at is null
                       and lower(btrim(taught.subject)) = lower(btrim(subject.subject)))
       )
     order by subject.sort_order, subject.subject
  `;
}
