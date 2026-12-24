import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  TUTOR_OPTIONS,
  isTutorOptionKey,
  isTutorOptionScope,
  type TutorOptionKey,
  type TutorOptionRuleVM,
  type TutorOptionScope,
  type TutorOptionValueVM,
} from '@iconicedu/shared-types';
import {
  latestRuleOn,
  mostSpecificRule,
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
      effectiveFrom: Date;
    }>
  >`
    select rule.id, rule.option, rule.scope, rule.subject_id as "subjectId",
           rule.tutor_profile_id as "tutorProfileId", rule.enabled,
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
            effectiveFrom: rule.effectiveFrom,
          },
        ]
      : [];
  });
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
