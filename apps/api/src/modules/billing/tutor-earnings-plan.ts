import type {
  TutorCoverUpOwedVM,
  TutorEarningAdjustmentVM,
  TutorEarningLessonVM,
  TutorEarningsPeriodVM,
  TutorEarningsTotalsVM,
  TutorPayTiming,
} from '@iconicedu/shared-types';

/**
 * Tutor earnings from billing outcomes (TASK-030, TASK-031, REQ-020). Pure, so
 * the tutor screen, the staff report and the payroll CSV all add up the same
 * rows. Pay comes from each lesson charge's recorded tutor pay; nothing here
 * reprices a lesson.
 */

export interface LessonNames {
  learnerName: string | null;
  subjectName: string | null;
  classroomTitle: string | null;
}

/** The current (newest) charge of one lesson. */
export interface EarningChargeFact extends LessonNames {
  chargeId: string;
  enrollmentId: string;
  occurrenceKey: string;
  billingDate: string;
  /** 'reversed' only for a lesson whose month was approved (its pay stays locked). */
  outcome: 'billable' | 'not_billable' | 'reversed';
  tutorProfileId: string;
  currency: string;
  scheduledMinutes: number;
  chargeMinutes: number;
  coverUpMinutes: number;
  tutorPayMinor: number;
  familyPriceMinor: number;
  payTiming: TutorPayTiming | null;
  familyPaid: boolean;
  /** Plain reason for a not-billable lesson. */
  notPaidReason: string | null;
}

export interface EarningCoverUpFact extends LessonNames {
  id: string;
  enrollmentId: string;
  occurrenceKey: string;
  /** Billing date of the original lesson. */
  lessonDate: string;
  originalTutorProfileId: string;
  coveringTutorProfileId: string;
  currency: string;
  missingMinutes: number;
  owedPayMinor: number;
  coveringPayMinor: number | null;
  status: 'owed' | 'scheduled' | 'confirmed' | 'credited' | 'cancelled';
  deadline: string;
  scheduledFor: string | null;
  /** Local date the cover-up was confirmed, in the billing timezone. */
  confirmedOn: string | null;
  payTiming: TutorPayTiming | null;
  familyPaid: boolean;
}

/** Pay fixed when the lesson's statement was approved (TASK-036). */
export interface EarningLockFact {
  tutorProfileId: string;
  currency: string;
  learnerName: string | null;
  enrollmentId: string;
  occurrenceKey: string;
  lockedChargeId: string;
  lockedPayMinor: number;
  /** YYYY-MM of the approved statement. */
  periodMonth: string;
  /** The lesson's current charge; zero pay when it is no longer billable. */
  currentChargeId: string;
  currentPayMinor: number;
  /** Local date the current charge was written. */
  currentWrittenOn: string;
}

/** A scheduled occurrence with no standing charge yet. */
export interface EarningOccurrenceFact extends LessonNames {
  enrollmentId: string;
  occurrenceKey: string;
  startAt: string;
  billingDate: string;
  tutorProfileId: string;
  currency: string;
  minutes: number;
  estimatedPayMinor: number;
  estimatedFamilyPriceMinor: number;
  /** The lesson is in the past and awaiting an outcome. */
  past: boolean;
  onHold: boolean;
  payTiming: TutorPayTiming;
}

/** The tutor's share of a late cancellation the family was not charged for (#370). */
export interface EarningLateCancelFact extends LessonNames {
  enrollmentId: string;
  occurrenceKey: string;
  changeId: string;
  tutorProfileId: string;
  currency: string;
  payMinor: number;
  /** Billing date of the cancellation. */
  earnedOn: string;
}

export interface EarningFacts {
  lateCancels: readonly EarningLateCancelFact[];
  charges: readonly EarningChargeFact[];
  coverUps: readonly EarningCoverUpFact[];
  locks: readonly EarningLockFact[];
  occurrences: readonly EarningOccurrenceFact[];
}

const lessonKey = (enrollmentId: string, occurrenceKey: string) =>
  `${enrollmentId}|${new Date(occurrenceKey).toISOString()}`;

export const monthOf = (date: string) => date.slice(0, 7);

/**
 * Splits a short lesson's tutor pay: the verified minutes are earned now and
 * the missing minutes once the cover-up is confirmed. The two parts always add
 * up to the recorded pay, so nothing is lost to rounding. The family share is
 * what goes back as credit if the cover-up never happens; it rounds down.
 */
export function coverUpAmounts(input: {
  tutorPayMinor: number;
  familyPriceMinor: number;
  chargeMinutes: number;
  missingMinutes: number;
}) {
  const { tutorPayMinor, familyPriceMinor, chargeMinutes, missingMinutes } = input;
  if (chargeMinutes <= 0 || missingMinutes <= 0 || missingMinutes > chargeMinutes)
    throw new RangeError('Invalid cover-up minutes');
  const owedPayMinor = Math.round((tutorPayMinor * missingMinutes) / chargeMinutes);
  return {
    owedPayMinor,
    verifiedPayMinor: tutorPayMinor - owedPayMinor,
    familyShareMinor: Math.floor((familyPriceMinor * missingMinutes) / chargeMinutes),
  };
}

/** Pay for a covering tutor at their own rate (REQ-019): rate × minutes ÷ base minutes. */
export function coveringPayOf(rateMinor: number, baseMinutes: number, minutes: number) {
  if (baseMinutes <= 0 || minutes <= 0) throw new RangeError('Invalid minutes');
  return Math.round((rateMinor * minutes) / baseMinutes);
}

function emptyTotals(): TutorEarningsTotalsVM {
  return {
    earnedMinor: 0,
    pendingMinor: 0,
    scheduledMinor: 0,
    payableMinor: 0,
    waitingMinor: 0,
    adjustmentsMinor: 0,
    notPaidCount: 0,
  };
}

interface BuildInput {
  tutorProfileId: string;
  /** YYYY-MM */
  month: string;
  facts: EarningFacts;
  showFamilyPrice: boolean;
  /** Today in the billing timezone. */
  today: string;
}

/** One tutor's month, one period per currency. */
export function buildTutorEarningsPeriods(input: BuildInput): TutorEarningsPeriodVM[] {
  const { tutorProfileId, month, facts, showFamilyPrice } = input;
  const rows: Array<TutorEarningLessonVM & { currency: string }> = [];
  const adjustments: Array<TutorEarningAdjustmentVM & { currency: string }> = [];
  const coverUpOf = new Map(
    facts.coverUps.map((row) => [lessonKey(row.enrollmentId, row.occurrenceKey), row]),
  );
  const lockOf = new Map(
    facts.locks.map((row) => [lessonKey(row.enrollmentId, row.occurrenceKey), row]),
  );

  const row = (
    base: Omit<TutorEarningLessonVM, 'payable' | 'familyPayment' | 'familyPriceMinor'> & {
      currency: string;
      familyPaid: boolean;
      familyPriceMinor: number | null;
    },
  ) => {
    const onCollection = base.payTiming === 'on_collection';
    const { familyPaid, familyPriceMinor, ...rest } = base;
    rows.push({
      ...rest,
      familyPayment: onCollection ? (familyPaid ? 'received' : 'pending') : null,
      payable: base.status === 'earned' && (!onCollection || familyPaid),
      familyPriceMinor: showFamilyPrice ? familyPriceMinor : null,
    });
  };

  for (const charge of facts.charges) {
    if (charge.tutorProfileId !== tutorProfileId || monthOf(charge.billingDate) !== month)
      continue;
    const key = lessonKey(charge.enrollmentId, charge.occurrenceKey);
    const lock = lockOf.get(key);
    const coverUp = coverUpOf.get(key);
    const payTiming = charge.payTiming ?? 'on_delivery';
    const common = {
      key: `${key}|lesson`,
      startAt: new Date(charge.occurrenceKey).toISOString(),
      date: charge.billingDate,
      learnerName: charge.learnerName,
      subjectName: charge.subjectName,
      classroomTitle: charge.classroomTitle,
      payTiming,
      currency: charge.currency,
      familyPaid: charge.familyPaid,
      familyPriceMinor: charge.familyPriceMinor,
      locked: Boolean(lock),
    };
    if (charge.outcome === 'not_billable' && !lock) {
      row({
        ...common,
        kind: 'lesson',
        minutes: charge.scheduledMinutes,
        status: 'not_paid',
        statusReason: charge.notPaidReason ?? 'Not billable',
        payMinor: 0,
      });
      continue;
    }
    const owed =
      charge.outcome === 'billable' && charge.coverUpMinutes > 0
        ? coverUp && coverUp.status !== 'cancelled'
          ? coverUp.owedPayMinor
          : coverUpAmounts({
              tutorPayMinor: charge.tutorPayMinor,
              familyPriceMinor: charge.familyPriceMinor,
              chargeMinutes: charge.chargeMinutes,
              missingMinutes: charge.coverUpMinutes,
            }).owedPayMinor
        : 0;
    // An approved month keeps its pay; a later change is an adjustment (below).
    const fullPay = lock ? lock.lockedPayMinor : charge.tutorPayMinor;
    const pay = Math.max(0, fullPay - owed);
    row({
      ...common,
      kind: 'lesson',
      minutes:
        charge.outcome === 'billable'
          ? charge.chargeMinutes - charge.coverUpMinutes
          : charge.scheduledMinutes,
      status: pay > 0 || charge.outcome === 'billable' ? 'earned' : 'not_paid',
      statusReason:
        charge.coverUpMinutes > 0
          ? `Short lesson: ${charge.coverUpMinutes} minutes owed as a cover-up`
          : null,
      payMinor: pay,
    });
  }

  for (const coverUp of facts.coverUps) {
    const key = lessonKey(coverUp.enrollmentId, coverUp.occurrenceKey);
    const base = {
      startAt: new Date(coverUp.occurrenceKey).toISOString(),
      learnerName: coverUp.learnerName,
      subjectName: coverUp.subjectName,
      classroomTitle: coverUp.classroomTitle,
      minutes: coverUp.missingMinutes,
      payTiming: coverUp.payTiming ?? 'on_delivery',
      currency: coverUp.currency,
      familyPaid: coverUp.familyPaid,
      familyPriceMinor: null,
      locked: false,
    };
    if (coverUp.status === 'confirmed') {
      // Earned in the month it was delivered, by whoever covered it.
      if (
        coverUp.coveringTutorProfileId !== tutorProfileId ||
        !coverUp.confirmedOn ||
        monthOf(coverUp.confirmedOn) !== month
      )
        continue;
      row({
        ...base,
        key: `${key}|cover_up`,
        kind: 'cover_up',
        date: coverUp.confirmedOn,
        status: 'earned',
        statusReason:
          coverUp.originalTutorProfileId === tutorProfileId
            ? 'Cover-up delivered'
            : 'Covered for another tutor',
        payMinor: coverUp.coveringPayMinor ?? 0,
      });
    } else if (coverUp.status === 'owed' || coverUp.status === 'scheduled') {
      if (coverUp.coveringTutorProfileId !== tutorProfileId) continue;
      if (monthOf(coverUp.lessonDate) !== month) continue;
      row({
        ...base,
        key: `${key}|cover_up_owed`,
        kind: 'cover_up_owed',
        date: coverUp.lessonDate,
        status: 'pending',
        statusReason: `Cover-up owed by ${coverUp.deadline}`,
        // Another tutor covering earns at their own rate once it is confirmed.
        payMinor:
          coverUp.originalTutorProfileId === tutorProfileId ? coverUp.owedPayMinor : 0,
      });
    } else if (
      coverUp.status === 'credited' &&
      coverUp.originalTutorProfileId === tutorProfileId &&
      monthOf(coverUp.lessonDate) === month
    ) {
      row({
        ...base,
        key: `${key}|cover_up_owed`,
        kind: 'cover_up_owed',
        date: coverUp.lessonDate,
        status: 'not_paid',
        statusReason: 'Cover-up not delivered; the minutes went back to the family',
        payMinor: 0,
      });
    }
  }

  for (const share of facts.lateCancels) {
    if (share.tutorProfileId !== tutorProfileId || monthOf(share.earnedOn) !== month)
      continue;
    row({
      key: `${lessonKey(share.enrollmentId, share.occurrenceKey)}|late_cancel|${share.changeId}`,
      kind: 'late_cancel',
      startAt: new Date(share.occurrenceKey).toISOString(),
      date: share.earnedOn,
      learnerName: share.learnerName,
      subjectName: share.subjectName,
      classroomTitle: share.classroomTitle,
      minutes: 0,
      status: 'earned',
      statusReason:
        'Late cancellation: part of your pay now, the rest if the make-up is taught',
      payMinor: share.payMinor,
      // The academy funds it, so it never waits for a family payment.
      payTiming: 'on_delivery',
      currency: share.currency,
      familyPaid: true,
      familyPriceMinor: null,
      locked: false,
    });
  }

  for (const occurrence of facts.occurrences) {
    if (
      occurrence.tutorProfileId !== tutorProfileId ||
      monthOf(occurrence.billingDate) !== month
    )
      continue;
    row({
      key: `${lessonKey(occurrence.enrollmentId, occurrence.occurrenceKey)}|lesson`,
      kind: 'lesson',
      startAt: occurrence.startAt,
      date: occurrence.billingDate,
      learnerName: occurrence.learnerName,
      subjectName: occurrence.subjectName,
      classroomTitle: occurrence.classroomTitle,
      minutes: occurrence.minutes,
      status: occurrence.past ? 'pending' : 'scheduled',
      statusReason: occurrence.past
        ? occurrence.onHold
          ? 'On hold until staff resolve it'
          : 'Awaiting confirmation'
        : null,
      payMinor: occurrence.estimatedPayMinor,
      payTiming: occurrence.payTiming,
      currency: occurrence.currency,
      familyPaid: false,
      familyPriceMinor: occurrence.estimatedFamilyPriceMinor,
      locked: false,
    });
  }

  // Late changes to approved months: listed in the month the change was written.
  for (const lock of facts.locks) {
    if (lock.currentChargeId === lock.lockedChargeId) continue;
    if (monthOf(lock.currentWrittenOn) !== month) continue;
    if (lock.tutorProfileId !== tutorProfileId) continue;
    const delta = lock.currentPayMinor - lock.lockedPayMinor;
    if (!delta) continue;
    adjustments.push({
      key: `${lessonKey(lock.enrollmentId, lock.occurrenceKey)}|adjustment`,
      startAt: new Date(lock.occurrenceKey).toISOString(),
      learnerName: lock.learnerName,
      forMonth: lock.periodMonth,
      deltaMinor: delta,
      reason:
        delta > 0
          ? 'Lesson outcome changed after the month was approved'
          : 'Lesson no longer payable after the month was approved',
      currency: lock.currency,
    });
  }

  const currencies = [
    ...new Set([
      ...rows.map((item) => item.currency),
      ...adjustments.map((a) => a.currency),
    ]),
  ].sort();
  return currencies.map((currency) => {
    const mine = rows
      .filter((item) => item.currency === currency)
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.startAt.localeCompare(b.startAt) ||
          a.key.localeCompare(b.key),
      );
    const adjusted = adjustments.filter((item) => item.currency === currency);
    const totals = emptyTotals();
    for (const item of mine) {
      if (item.status === 'earned') {
        totals.earnedMinor += item.payMinor;
        if (item.payable) totals.payableMinor += item.payMinor;
        else totals.waitingMinor += item.payMinor;
      } else if (item.status === 'pending') totals.pendingMinor += item.payMinor;
      else if (item.status === 'scheduled') totals.scheduledMinor += item.payMinor;
      else totals.notPaidCount += 1;
    }
    for (const item of adjusted) totals.adjustmentsMinor += item.deltaMinor;
    // Adjustments correct approved pay, so they are paid with this month.
    totals.payableMinor += totals.adjustmentsMinor;
    const strip = <T extends { currency: string }>({ currency: _c, ...rest }: T) => rest;
    return {
      month,
      currency,
      totals,
      payable: mine.filter((item) => item.payable).map(strip),
      waitingForFamilyPayment: mine
        .filter((item) => item.status === 'earned' && !item.payable)
        .map(strip),
      other: mine.filter((item) => item.status !== 'earned').map(strip),
      adjustments: adjusted.map(strip),
    };
  });
}

/** Cover-ups a tutor still has to teach. */
export function coverUpsOwedBy(
  tutorProfileId: string,
  coverUps: readonly EarningCoverUpFact[],
  today: string,
): TutorCoverUpOwedVM[] {
  return coverUps
    .filter(
      (row) =>
        row.coveringTutorProfileId === tutorProfileId &&
        (row.status === 'owed' || row.status === 'scheduled'),
    )
    .map((row) => ({
      id: row.id,
      startAt: new Date(row.occurrenceKey).toISOString(),
      learnerName: row.learnerName,
      missingMinutes: row.missingMinutes,
      deadline: row.deadline,
      status: row.status as 'owed' | 'scheduled',
      scheduledFor: row.scheduledFor,
      overdue: row.deadline < today,
    }))
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
}

const csvCell = (value: string | number) => {
  const text = String(value);
  // Quote everything that could break a row, and neutralise spreadsheet formulas.
  const safe = /^[=+\-@]/.test(text) && typeof value === 'string' ? `'${text}` : text;
  return /[",\n\r]/.test(safe) || safe !== text ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function formatMinorPlain(amountMinor: number, currency: string) {
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(amountMinor);
  if (!digits) return `${sign}${abs}`;
  const unit = 10 ** digits;
  return `${sign}${Math.floor(abs / unit)}.${String(abs % unit).padStart(digits, '0')}`;
}

/**
 * The payroll CSV: only what is payable (payable lessons and adjustments), one
 * row each, so its total equals the sum of the tutors' payable totals.
 */
export function payrollCsv(
  tutors: ReadonlyArray<{
    tutorProfileId: string;
    tutorName: string | null;
    periods: readonly TutorEarningsPeriodVM[];
  }>,
) {
  const lines = [
    [
      'tutor_id',
      'tutor_name',
      'month',
      'currency',
      'kind',
      'date',
      'learner',
      'subject',
      'minutes',
      'pay_minor',
      'pay',
    ].join(','),
  ];
  for (const tutor of tutors) {
    for (const period of tutor.periods) {
      for (const item of period.payable)
        lines.push(
          [
            tutor.tutorProfileId,
            tutor.tutorName ?? '',
            period.month,
            period.currency,
            item.kind,
            item.date,
            item.learnerName ?? '',
            item.subjectName ?? '',
            item.minutes,
            item.payMinor,
            formatMinorPlain(item.payMinor, period.currency),
          ]
            .map(csvCell)
            .join(','),
        );
      for (const item of period.adjustments)
        lines.push(
          [
            tutor.tutorProfileId,
            tutor.tutorName ?? '',
            period.month,
            period.currency,
            'adjustment',
            item.startAt.slice(0, 10),
            item.learnerName ?? '',
            `for ${item.forMonth}`,
            0,
            item.deltaMinor,
            formatMinorPlain(item.deltaMinor, period.currency),
          ]
            .map(csvCell)
            .join(','),
        );
    }
  }
  return `${lines.join('\n')}\n`;
}
