import {
  governingOfferRule,
  type OfferCombinationRow,
  type OfferLessonScope,
  type OfferRuleRow,
} from './automatic-offers';

/**
 * ADR-024: monthly-lessons offers. Pure rules: how many lessons a child had in
 * a month, and what the month's saving is. The reader in
 * `monthly-offers.reader.ts` loads the rows and pays the saving.
 */

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

/** A weekly class as the monthly count sees it. */
export interface MonthlyClass {
  enrollmentId: string;
  /** YYYY-MM-DD: lessons count from here. */
  billingStartDate: string;
  /** YYYY-MM-DD the class ends, or null while it runs. */
  withdrawnFrom: string | null;
  /** The class's weekday (MO…SU), and later weekdays after a time change. */
  weekdays: Array<{ from: string; weekday: string }>;
  /** YYYY-MM-DD dates of one-off extra lessons (ADR-025). */
  extraDates?: string[];
}

/** A recorded lesson change on a class: only a family cancellation that is charged or not forgiven loses the lesson. */
export interface MonthlyCancellation {
  enrollmentId: string;
  /** YYYY-MM-DD the lesson was scheduled for. */
  date: string;
  /** True for a tutor cancellation or a forgiven late cancellation: it still counts. */
  stillCounts: boolean;
}

export function monthStartOf(date: string) {
  return `${date.slice(0, 7)}-01`;
}

export function nextMonthStart(month: string) {
  const value = new Date(`${month}T00:00:00.000Z`);
  value.setUTCMonth(value.getUTCMonth() + 1);
  return value.toISOString().slice(0, 10);
}

function* daysOf(from: string, to: string) {
  const day = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  while (day < end) {
    yield day.toISOString().slice(0, 10);
    day.setUTCDate(day.getUTCDate() + 1);
  }
}

function weekdayOn(lesson: MonthlyClass, date: string) {
  let current: string | null = null;
  for (const change of [...lesson.weekdays].sort((a, b) => a.from.localeCompare(b.from)))
    if (change.from <= date) current = change.weekday;
  return current ?? lesson.weekdays[0]?.weekday ?? null;
}

/**
 * The child's lessons in a month: every weekly lesson date of their classes,
 * whether it has happened or not, less family cancellations that were not
 * forgiven. Closures, tutor cancellations and forgiven cancellations count, so
 * nothing the family does not control costs them the saving. `until` stops the
 * count early (exclusive), for "so far" figures.
 */
export function monthlyLessonDates(
  classes: readonly MonthlyClass[],
  cancellations: readonly MonthlyCancellation[],
  month: string,
  until = nextMonthStart(month),
) {
  const lost = new Set(
    cancellations
      .filter((change) => !change.stillCounts)
      .map((change) => `${change.enrollmentId}|${change.date}`),
  );
  const dates: Array<{ enrollmentId: string; date: string }> = [];
  for (const lesson of classes) {
    const end = until < nextMonthStart(month) ? until : nextMonthStart(month);
    for (const date of daysOf(month, end)) {
      if (date < lesson.billingStartDate) continue;
      if (lesson.withdrawnFrom && date >= lesson.withdrawnFrom) continue;
      const weekday = weekdayOn(lesson, date);
      if (!weekday || WEEKDAYS[new Date(`${date}T00:00:00.000Z`).getUTCDay()] !== weekday)
        continue;
      if (lost.has(`${lesson.enrollmentId}|${date}`)) continue;
      dates.push({ enrollmentId: lesson.enrollmentId, date });
    }
    for (const date of lesson.extraDates ?? []) {
      if (date < month || date >= end || lost.has(`${lesson.enrollmentId}|${date}`))
        continue;
      dates.push({ enrollmentId: lesson.enrollmentId, date });
    }
  }
  return dates;
}

/** A charged lesson the saving can be paid on. */
export interface MonthlyCharge {
  learnerProfileId: string;
  subjectId: string;
  tutorProfileId: string;
  classroomId: string | null;
  billingDate: string;
  /** What the family paid for it, tax included. */
  paidMinor: number;
  /** Automatic offers already in its price, as a share of its price before them. */
  appliedOfferBasisPoints: number;
}

export interface MonthlySaving {
  offerId: string;
  label: string;
  basisPoints: number;
  savingMinor: number;
}

function roundHalfUp(numerator: number, denominator: number) {
  return Math.floor((numerator * 2 + denominator) / (denominator * 2));
}

/**
 * The month's saving for one child, per governing rule: the rule's share of
 * what was paid for each lesson it applies to, once the child reached the
 * rule's lesson count. Combined with the lesson's own offers by the academy's
 * rule: with "largest only" it adds only what is above them; with "add up" it
 * fills up to the cap.
 */
export function monthlySavings(input: {
  rows: readonly OfferRuleRow[];
  combinations: readonly OfferCombinationRow[];
  charges: readonly MonthlyCharge[];
  lessonsCounted: number;
  month: string;
}): MonthlySaving[] {
  const combination = [...input.combinations]
    .filter((row) => row.effectiveFrom <= input.month)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? {
    mode: 'best_single' as const,
    capBasisPoints: 2000,
  };
  const byRule = new Map<string, MonthlySaving>();
  for (const charge of input.charges) {
    const scope: OfferLessonScope = {
      subjectId: charge.subjectId,
      tutorProfileId: charge.tutorProfileId,
      classroomId: charge.classroomId,
    };
    // The rule in effect at the start of the month governs the whole month.
    const rule = governingOfferRule(input.rows, 'monthly_lessons', scope, input.month);
    if (!rule?.enabled || input.lessonsCounted < rule.minCount) continue;
    const extra =
      combination.mode === 'best_single'
        ? Math.max(rule.basisPoints - charge.appliedOfferBasisPoints, 0)
        : Math.max(
            Math.min(
              rule.basisPoints,
              combination.capBasisPoints - charge.appliedOfferBasisPoints,
            ),
            0,
          );
    if (!extra || charge.paidMinor <= 0) continue;
    const saving = roundHalfUp(charge.paidMinor * extra, 10_000);
    const current = byRule.get(rule.id) ?? {
      offerId: rule.id,
      label: rule.label,
      basisPoints: rule.basisPoints,
      savingMinor: 0,
    };
    current.savingMinor += saving;
    byRule.set(rule.id, current);
  }
  return [...byRule.values()].filter((saving) => saving.savingMinor > 0);
}

/**
 * Where a child stands this month for the monthly offer on their classes:
 * lessons counted so far and expected by month end, and the rule. Null when no
 * class has the offer on.
 */
export function monthlyProgress(input: {
  rows: readonly OfferRuleRow[];
  scopes: readonly OfferLessonScope[];
  classes: readonly MonthlyClass[];
  cancellations: readonly MonthlyCancellation[];
  today: string;
}) {
  const month = monthStartOf(input.today);
  const rules = input.scopes
    .map((scope) => governingOfferRule(input.rows, 'monthly_lessons', scope, month))
    .filter((rule): rule is OfferRuleRow => !!rule?.enabled);
  if (!rules.length) return null;
  // The easiest rule to reach is the one to show.
  const rule = [...rules].sort(
    (a, b) => a.minCount - b.minCount || b.basisPoints - a.basisPoints,
  )[0]!;
  const expected = monthlyLessonDates(input.classes, input.cancellations, month).length;
  return {
    offerId: rule.id,
    label: rule.label,
    basisPoints: rule.basisPoints,
    minCount: rule.minCount,
    month,
    expected,
  };
}
