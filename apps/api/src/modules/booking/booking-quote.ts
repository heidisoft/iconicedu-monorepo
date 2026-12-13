import { createHash } from 'node:crypto';
import type {
  BookingLessonVM,
  FirstCreditPurchaseOption,
  FirstCreditPurchaseQuoteVM,
  PayAfterEstimateVM,
  PayAfterTermsVM,
} from '@iconicedu/shared-types';
import { getLocalDate, toUtcFromLocal } from '@iconicedu/utils';
import { quoteCreditPurchase } from '@iconicedu/api/modules/billing/credit-quote';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Adds months to a YYYY-MM-DD or YYYY-MM date and returns the first of that month. */
export function firstOfMonth(date: string, addMonths = 0) {
  const [year, month] = date.split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) + addMonths;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * The last instant whose lessons are quoted with a booking: the offering's
 * horizon, extended to the end of the month after the first lesson so the
 * "this month and next" option is always fully priced.
 */
export function bookingHorizonEnd(
  firstLessonAt: string,
  horizonWeeks: number,
  billingTimezone: string,
) {
  const firstDate = getLocalDate(firstLessonAt, billingTimezone);
  if (!firstDate) throw new RangeError('Invalid first lesson time');
  const monthAfterNextStart = toUtcFromLocal(
    firstOfMonth(firstDate, 2),
    '00:00',
    billingTimezone,
  );
  if (!monthAfterNextStart) throw new RangeError('Invalid billing timezone');
  const byHorizon = Date.parse(firstLessonAt) + horizonWeeks * 7 * DAY_MS;
  // Coverage includes lessons that start at the end instant, so stop just before the 1st.
  return new Date(Math.max(byHorizon, Date.parse(monthAfterNextStart) - 1));
}

interface OfferingPurchaseRules {
  allowedFirstPurchases: readonly string[];
  defaultFirstPurchase: string;
  firstPurchaseLessonCount: number | null;
}

function lessonsFor(
  option: FirstCreditPurchaseOption,
  lessons: readonly BookingLessonVM[],
  lessonCount: number | null,
) {
  const firstMonth = firstOfMonth(lessons[0]!.billingDate);
  switch (option) {
    case 'first_lesson':
      return lessons.slice(0, 1);
    case 'rest_of_month':
      return lessons.filter((lesson) => firstOfMonth(lesson.billingDate) === firstMonth);
    case 'this_and_next_month': {
      const nextMonth = firstOfMonth(firstMonth, 1);
      return lessons.filter((lesson) => {
        const month = firstOfMonth(lesson.billingDate);
        return month === firstMonth || month === nextMonth;
      });
    }
    case 'lesson_count':
      return lessonCount ? lessons.slice(0, lessonCount) : [];
  }
}

/** Prices each allowed first credit purchase on the server, netted against available credit (REQ-009). */
export function quoteFirstPurchaseOptions(
  lessons: readonly BookingLessonVM[],
  offering: OfferingPurchaseRules,
  availableCreditMinor: number,
): FirstCreditPurchaseQuoteVM[] {
  if (!lessons.length) return [];
  const options: FirstCreditPurchaseQuoteVM[] = [];
  for (const option of offering.allowedFirstPurchases as FirstCreditPurchaseOption[]) {
    const covered = lessonsFor(option, lessons, offering.firstPurchaseLessonCount);
    // A set lesson count beyond the quoted horizon cannot be priced honestly.
    if (
      !covered.length ||
      (option === 'lesson_count' && covered.length !== offering.firstPurchaseLessonCount)
    )
      continue;
    const credit = quoteCreditPurchase(
      covered.map((lesson) => ({ uncoveredMinor: lesson.priceMinor })),
      availableCreditMinor,
    );
    const coveredLessonStarts = covered.map((lesson) => lesson.startAt);
    const coveredStarts = new Set(coveredLessonStarts);
    options.push({
      option,
      coveredLessonStarts,
      nextLessonOutsidePurchase:
        lessons.find((lesson) => !coveredStarts.has(lesson.startAt)) ?? null,
      lessonCount: covered.length,
      lessonsMinor: credit.uncoveredMinor,
      availableCreditAppliedMinor: credit.availableCreditAppliedMinor,
      chargeTodayMinor: credit.purchaseMinor,
      isDefault: option === offering.defaultFirstPurchase,
    });
  }
  return options;
}

/** The first pay-after bill: the first lesson's month, issued after the completion cutoff (REQ-005). */
export function estimatePayAfter(
  lessons: readonly BookingLessonVM[],
  settings: { completionCutoffDays: number; dueWindowDays: number },
): PayAfterEstimateVM | null {
  if (!lessons.length) return null;
  const firstMonth = firstOfMonth(lessons[0]!.billingDate);
  const firstBillEstimateMinor = lessons
    .filter((lesson) => firstOfMonth(lesson.billingDate) === firstMonth)
    .reduce((total, lesson) => total + lesson.priceMinor, 0);
  const issueDate = addDays(firstOfMonth(firstMonth, 1), settings.completionCutoffDays);
  return {
    firstBillEstimateMinor,
    firstBillMonth: firstMonth.slice(0, 7),
    firstBillIssueDate: issueDate,
    firstBillDueDate: addDays(issueDate, settings.dueWindowDays),
  };
}

/** A stable fingerprint of what the family was shown, so a stale quote is detected before holding. */
export function quoteVersionOf(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/**
 * Version of the pay-after-lessons terms document families accept. Bump it when
 * the wording changes; open holds then present the new version and a family
 * that accepted the old one is asked to review again.
 */
export const PAY_AFTER_TERMS_DOCUMENT_VERSION = 'pay-after-terms-2026-12';

/** Independent version for the protections shown to lesson-credit families. */
export const LESSON_CREDIT_TERMS_DOCUMENT_VERSION = 'lesson-credit-terms-2026-12-v2';

export function lessonCreditTermsOf(policy: {
  cancellationCutoffHours: number;
  lateCancelAllowancePerMonth?: number;
  lateMovesCount?: boolean;
}) {
  const terms = {
    documentVersion: LESSON_CREDIT_TERMS_DOCUMENT_VERSION,
    cancellationCutoffHours: policy.cancellationCutoffHours,
    ...(policy.lateCancelAllowancePerMonth
      ? { lateCancelAllowancePerMonth: policy.lateCancelAllowancePerMonth }
      : {}),
    ...(policy.lateMovesCount ? { lateMovesCount: true as const } : {}),
    paidCreditRefundableWhenUnused: true as const,
    promotionalCreditRefundable: false as const,
    creditExpires: false as const,
  };
  return { version: quoteVersionOf(terms), ...terms };
}

/** The terms shown with a pay-after hold, versioned over everything the family reads. */
export function payAfterTermsOf(
  policy: {
    cancellationCutoffHours: number;
    lateCancellationBillable: boolean;
    lateCancelAllowancePerMonth?: number;
    lateMovesCount?: boolean;
    noShowBillable: boolean;
    completionCutoffDays: number;
    dueWindowDays: number;
    gracePeriodDays: number;
  },
  estimate: PayAfterEstimateVM,
): PayAfterTermsVM {
  const terms = {
    documentVersion: PAY_AFTER_TERMS_DOCUMENT_VERSION,
    cancellationCutoffHours: policy.cancellationCutoffHours,
    lateCancellationBillable: policy.lateCancellationBillable,
    // Left out when off, so terms without an allowance keep their version.
    ...(policy.lateCancelAllowancePerMonth
      ? { lateCancelAllowancePerMonth: policy.lateCancelAllowancePerMonth }
      : {}),
    ...(policy.lateMovesCount ? { lateMovesCount: true as const } : {}),
    noShowBillable: policy.noShowBillable,
    completionCutoffDays: policy.completionCutoffDays,
    dueWindowDays: policy.dueWindowDays,
    gracePeriodDays: policy.gracePeriodDays,
    estimate,
  };
  return { version: quoteVersionOf(terms), ...terms };
}
