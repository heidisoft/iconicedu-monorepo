import type {
  AppliedOfferVM,
  AutomaticOfferScope,
  AutomaticOfferType,
  NextOfferVM,
  OfferCombinationMode,
} from '@iconicedu/shared-types';
import type { LessonDiscountRule } from './lesson-price';

/**
 * ADR-023: automatic offers. Pure rules: which offer rule wins for a lesson,
 * whether the learner and family qualify on a date, and how several offers
 * combine. The reader in `automatic-offers.reader.ts` loads the rows and counts.
 */

export interface OfferRuleRow {
  id: string;
  offerType: AutomaticOfferType;
  scope: AutomaticOfferScope;
  subjectId: string | null;
  tutorProfileId: string | null;
  classroomId: string | null;
  enabled: boolean;
  minCount: number;
  basisPoints: number;
  label: string;
  /** YYYY-MM-DD. */
  effectiveFrom: string;
}

export interface OfferCombinationRow {
  id: string;
  mode: OfferCombinationMode;
  capBasisPoints: number;
  effectiveFrom: string;
}

export interface OfferLessonScope {
  subjectId: string;
  tutorProfileId: string;
  classroomId?: string | null;
}

/** A weekly class as offers count it. */
export interface CountedEnrollment {
  learnerProfileId: string;
  billingFamilyId: string;
  /** YYYY-MM-DD: lessons start counting from here. */
  billingStartDate: string;
  /** YYYY-MM-DD the class ends, or null while it runs. */
  withdrawnFrom: string | null;
  /** Withdrawn with no dated end: it never counts. */
  withdrawnWithoutDate?: boolean;
}

export interface OfferCounts {
  /** Children in the billing family with a weekly class that counts. */
  familyChildren: number;
  /** The learner's weekly classes that count, across subjects and tutors. */
  learnerWeeklyClasses: number;
  /** When the learner's first class ever started counting (ADR-024 new child). */
  learnerFirstClassFrom?: string | null;
  /** Whether a brother or sister in the same family had a class then. */
  siblingAtFirstClass?: boolean;
}

/** Most specific first (ADR-023). */
const SCOPE_ORDER: readonly AutomaticOfferScope[] = [
  'classroom',
  'tutor_subject',
  'tutor',
  'subject',
  'organization',
];

const DEFAULT_COMBINATION = { mode: 'best_single' as const, capBasisPoints: 2000 };

function matchesScope(row: OfferRuleRow, lesson: OfferLessonScope) {
  switch (row.scope) {
    case 'organization':
      return true;
    case 'subject':
      return row.subjectId === lesson.subjectId;
    case 'tutor':
      return row.tutorProfileId === lesson.tutorProfileId;
    case 'tutor_subject':
      return (
        row.tutorProfileId === lesson.tutorProfileId && row.subjectId === lesson.subjectId
      );
    case 'classroom':
      return !!lesson.classroomId && row.classroomId === lesson.classroomId;
  }
}

function latestOn<R extends { effectiveFrom: string }>(rows: readonly R[], date: string) {
  let selected: R | null = null;
  for (const row of rows) {
    if (
      row.effectiveFrom <= date &&
      (!selected || row.effectiveFrom > selected.effectiveFrom)
    )
      selected = row;
  }
  return selected;
}

/**
 * The rule of one type that governs a lesson on a date: the most specific scope
 * with a rule in effect. It may be switched off; null when no scope has one.
 */
export function governingOfferRule(
  rows: readonly OfferRuleRow[],
  offerType: AutomaticOfferType,
  lesson: OfferLessonScope,
  date: string,
): OfferRuleRow | null {
  for (const scope of SCOPE_ORDER) {
    const row = latestOn(
      rows.filter(
        (candidate) =>
          candidate.offerType === offerType &&
          candidate.scope === scope &&
          matchesScope(candidate, lesson),
      ),
      date,
    );
    if (row) return row;
  }
  return null;
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * Whether a weekly class counts on a date: from its billing start until it ends,
 * and for `graceDays` after, so losing an offer waits for notice (ADR-018).
 * Paused classes keep counting.
 */
export function countsOn(enrollment: CountedEnrollment, date: string, graceDays: number) {
  if (enrollment.withdrawnWithoutDate) return false;
  if (enrollment.billingStartDate > date) return false;
  if (!enrollment.withdrawnFrom) return true;
  return date < addDays(enrollment.withdrawnFrom, Math.max(graceDays, 0));
}

export function offerCountsOn(
  enrollments: readonly CountedEnrollment[],
  who: { learnerProfileId: string; billingFamilyId?: string | null },
  date: string,
  graceDays: number,
): OfferCounts {
  const counting = enrollments.filter((enrollment) =>
    countsOn(enrollment, date, graceDays),
  );
  const children = new Set(
    counting
      .filter(
        (enrollment) =>
          !!who.billingFamilyId && enrollment.billingFamilyId === who.billingFamilyId,
      )
      .map((enrollment) => enrollment.learnerProfileId),
  );
  const firstClassFrom =
    enrollments
      .filter(
        (enrollment) =>
          enrollment.learnerProfileId === who.learnerProfileId &&
          !enrollment.withdrawnWithoutDate,
      )
      .map((enrollment) => enrollment.billingStartDate)
      .sort()[0] ?? null;
  const siblingAtFirstClass =
    !!firstClassFrom &&
    !!who.billingFamilyId &&
    enrollments.some(
      (enrollment) =>
        enrollment.billingFamilyId === who.billingFamilyId &&
        enrollment.learnerProfileId !== who.learnerProfileId &&
        countsOn(enrollment, firstClassFrom, graceDays),
    );
  return {
    familyChildren: children.size,
    learnerWeeklyClasses: counting.filter(
      (enrollment) => enrollment.learnerProfileId === who.learnerProfileId,
    ).length,
    learnerFirstClassFrom: firstClassFrom,
    siblingAtFirstClass,
  };
}

/** Whether a lesson on `date` is within a new child's welcome weeks (ADR-024). */
function inWelcomeWeeks(counts: OfferCounts, weeks: number, date: string) {
  if (!counts.learnerFirstClassFrom || !counts.siblingAtFirstClass) return false;
  return (
    date >= counts.learnerFirstClassFrom &&
    date < addDays(counts.learnerFirstClassFrom, weeks * 7)
  );
}

export interface ResolvedOffers {
  rules: LessonDiscountRule[];
  applied: AppliedOfferVM[];
}

/** The offers a lesson gets on a date, combined by the academy's rule. */
export function resolveOffers(
  rows: readonly OfferRuleRow[],
  combinations: readonly OfferCombinationRow[],
  lesson: OfferLessonScope,
  counts: OfferCounts,
  date: string,
): ResolvedOffers {
  const qualifying = (['family', 'weekly_plan', 'new_child'] as const).flatMap(
    (offerType) => {
      const rule = governingOfferRule(rows, offerType, lesson, date);
      if (!rule?.enabled) return [];
      const qualifies =
        offerType === 'new_child'
          ? inWelcomeWeeks(counts, rule.minCount, date)
          : (offerType === 'family'
              ? counts.familyChildren
              : counts.learnerWeeklyClasses) >= rule.minCount;
      return qualifies ? [{ rule, basisPoints: rule.basisPoints }] : [];
    },
  );
  if (!qualifying.length) return { rules: [], applied: [] };
  const combination = latestOn(combinations, date) ?? DEFAULT_COMBINATION;
  // Largest first; on a tie the family offer, so the order is stable.
  const ordered = [...qualifying].sort((a, b) => b.basisPoints - a.basisPoints);
  let chosen: typeof qualifying;
  if (combination.mode === 'best_single') {
    chosen = ordered.slice(0, 1);
  } else {
    let left = combination.capBasisPoints;
    chosen = [];
    for (const offer of ordered) {
      const basisPoints = Math.min(offer.basisPoints, left);
      if (basisPoints <= 0) break;
      chosen.push({ ...offer, basisPoints });
      left -= basisPoints;
    }
  }
  return {
    rules: chosen.map(({ rule, basisPoints }) => ({
      settingId: rule.id,
      scope: 'offer',
      label: rule.label,
      value: { kind: 'percentage', basisPoints },
    })),
    applied: chosen.map(({ rule, basisPoints }) => ({
      offerType: rule.offerType as AppliedOfferVM['offerType'],
      label: rule.label,
      basisPoints,
    })),
  };
}

/**
 * The weekly-plan saving one more class would reach, for the booking prompt.
 * Null when the offer is off for this lesson or already reached.
 */
export function nextWeeklyPlanOffer(
  rows: readonly OfferRuleRow[],
  lesson: OfferLessonScope,
  learnerWeeklyClasses: number,
  date: string,
): NextOfferVM | null {
  const rule = governingOfferRule(rows, 'weekly_plan', lesson, date);
  if (!rule?.enabled || learnerWeeklyClasses >= rule.minCount) return null;
  return {
    offerType: 'weekly_plan',
    label: rule.label,
    basisPoints: rule.basisPoints,
    classesNeeded: rule.minCount - learnerWeeklyClasses,
  };
}
