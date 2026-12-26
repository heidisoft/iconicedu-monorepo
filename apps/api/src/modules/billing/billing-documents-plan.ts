import { createHash } from 'node:crypto';

/** One scheduled lesson-credit lesson, priced, with the credit already set aside for it. */
export interface UpcomingLesson {
  enrollmentId: string;
  learnerProfileId: string;
  classroomId: string | null;
  startAt: string;
  billingDate: string;
  /** What the family pays for the lesson, tax included. */
  priceMinor: number;
  /** Tax within `priceMinor` (REQ-017); absent when no tax applies. */
  taxMinor?: number;
  reservedMinor: number;
}

export interface TopUpLine {
  enrollmentId: string;
  learnerProfileId: string;
  classroomId: string | null;
  lessons: Array<{ startAt: string; amountMinor: number; taxMinor?: number }>;
  amountMinor: number;
}

const MONTH_LABEL = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * Explains a top-up line to the family (REQ-004): the monthly top-up keeps the
 * next month's scheduled lessons paid ahead, and a catch-up pays for lessons
 * added since. Both show the count, so a change in weekly classes is visible.
 */
export function topUpLineDescription(input: {
  learnerName: string;
  kind: 'credit_top_up' | 'catch_up_top_up';
  /** First day of the month the lessons fall in (YYYY-MM-DD). */
  month: string;
  lessonCount: number;
}) {
  const lessons = `${input.lessonCount} lesson${input.lessonCount === 1 ? '' : 's'}`;
  const month = MONTH_LABEL.format(new Date(`${input.month.slice(0, 10)}T00:00:00Z`));
  return input.kind === 'credit_top_up'
    ? `${input.learnerName}: ${lessons} scheduled in ${month}, paid a month ahead`
    : `${input.learnerName}: ${lessons} in ${month} not yet covered by your credit`;
}

export interface CreditTopUpPlan {
  /** Lessons available credit covers now: reserve them without asking for money. */
  reserveNow: Array<{ lesson: UpcomingLesson; amountMinor: number }>;
  /** Lessons the top-up funds, grouped by classroom; empty when credit covers everything. */
  lines: TopUpLine[];
  subtotalMinor: number;
  /** Available credit left after reserving, netted from the top-up (REQ-004). */
  creditAppliedMinor: number;
  totalDueMinor: number;
}

/**
 * The tax within the part of a lesson a top-up funds: the lesson's tax in
 * proportion, rounded down, so a partly reserved lesson never shows more tax
 * than the lesson carries (REQ-017).
 */
function taxShare(lesson: UpcomingLesson, amountMinor: number) {
  if (!lesson.taxMinor || lesson.priceMinor <= 0) return 0;
  if (amountMinor >= lesson.priceMinor) return lesson.taxMinor;
  return Math.floor((lesson.taxMinor * amountMinor) / lesson.priceMinor);
}

/**
 * Plans a credit top-up for a set of upcoming lessons (TASK-009, REQ-004).
 * Lessons are taken in date order. Available credit reserves whole lessons
 * until one doesn't fit; every later lesson goes on the top-up, and the credit
 * left over is netted from it. So the family is asked only for what credit
 * doesn't already cover, and a top-up is never created when it covers all.
 */
export function planCreditTopUp(
  lessons: readonly UpcomingLesson[],
  availableMinor: number,
): CreditTopUpPlan {
  const ordered = [...lessons].sort((a, b) => a.startAt.localeCompare(b.startAt));
  let available = Math.max(availableMinor, 0);
  const reserveNow: CreditTopUpPlan['reserveNow'] = [];
  const toFund: Array<{ lesson: UpcomingLesson; amountMinor: number }> = [];
  for (const lesson of ordered) {
    const need = lesson.priceMinor - lesson.reservedMinor;
    if (need <= 0) continue;
    if (!toFund.length && need <= available) {
      reserveNow.push({ lesson, amountMinor: need });
      available -= need;
    } else {
      toFund.push({ lesson, amountMinor: need });
    }
  }
  const lines = new Map<string, TopUpLine>();
  for (const { lesson, amountMinor } of toFund) {
    const line = lines.get(lesson.enrollmentId) ?? {
      enrollmentId: lesson.enrollmentId,
      learnerProfileId: lesson.learnerProfileId,
      classroomId: lesson.classroomId,
      lessons: [],
      amountMinor: 0,
    };
    line.lessons.push({
      startAt: lesson.startAt,
      amountMinor,
      ...(lesson.taxMinor ? { taxMinor: taxShare(lesson, amountMinor) } : {}),
    });
    line.amountMinor += amountMinor;
    lines.set(lesson.enrollmentId, line);
  }
  const subtotalMinor = toFund.reduce((total, item) => total + item.amountMinor, 0);
  const creditAppliedMinor = toFund.length ? Math.min(available, subtotalMinor) : 0;
  return {
    reserveNow,
    lines: [...lines.values()],
    subtotalMinor,
    creditAppliedMinor,
    totalDueMinor: subtotalMinor - creditAppliedMinor,
  };
}

export interface BillableCharge {
  chargeId: string;
  enrollmentId: string;
  learnerProfileId: string;
  classroomId: string | null;
  startAt: string;
  amountMinor: number;
}

export interface BillAdjustment {
  /** The line on an issued bill that no longer stands. */
  adjustsLineId: string;
  enrollmentId: string | null;
  learnerProfileId: string | null;
  classroomId: string | null;
  startAt: string;
  amountMinor: number;
}

export interface LessonsBillPlan {
  kind: 'lessons_bill' | 'credit_note';
  charges: BillableCharge[];
  adjustments: BillAdjustment[];
  subtotalMinor: number;
  creditAppliedMinor: number;
  totalDueMinor: number;
}

/**
 * Plans the month's lessons bill (TASK-009, REQ-005): every billable
 * pay-after lesson not yet billed, plus negative lines for billed lessons
 * whose outcome changed. Available credit is applied before the amount due.
 * When adjustments outweigh new lessons the result is a credit note, and its
 * amount becomes credit for the family.
 */
export function planLessonsBill(
  charges: readonly BillableCharge[],
  adjustments: readonly BillAdjustment[],
  availableMinor: number,
): LessonsBillPlan | null {
  if (!charges.length && !adjustments.length) return null;
  const subtotalMinor =
    charges.reduce((total, charge) => total + charge.amountMinor, 0) -
    adjustments.reduce((total, adjustment) => total + adjustment.amountMinor, 0);
  if (subtotalMinor < 0)
    return {
      kind: 'credit_note',
      charges: [...charges],
      adjustments: [...adjustments],
      subtotalMinor,
      creditAppliedMinor: 0,
      totalDueMinor: 0,
    };
  const creditAppliedMinor = Math.min(Math.max(availableMinor, 0), subtotalMinor);
  return {
    kind: 'lessons_bill',
    charges: [...charges],
    adjustments: [...adjustments],
    subtotalMinor,
    creditAppliedMinor,
    totalDueMinor: subtotalMinor - creditAppliedMinor,
  };
}

/** An open amount the family can pay. */
export interface OpenItem {
  kind: 'document' | 'owed_lesson';
  id: string;
  outstandingMinor: number;
  /** YYYY-MM-DD; owed lessons are due on their lesson date. */
  dueDate: string;
  description: string;
}

export interface PaymentQuote {
  items: Array<OpenItem & { position: number }>;
  totalMinor: number;
  version: string;
}

/**
 * Prices a family payment on the server (TASK-011, REQ-026). Amounts owed
 * for lessons already taken come first, then the chosen items oldest due
 * first; Pay all due takes every open item. The version fingerprints the
 * items and amounts, so a payment is created only for the total the family
 * accepted.
 */
export function quoteFamilyPayment(
  open: readonly OpenItem[],
  selection: { payAll: true } | { itemIds: readonly string[] },
): PaymentQuote {
  const chosen =
    'payAll' in selection
      ? open
      : open.filter(
          (item) => item.kind === 'owed_lesson' || selection.itemIds.includes(item.id),
        );
  const items = [...chosen]
    .filter((item) => item.outstandingMinor > 0)
    .sort(
      (a, b) =>
        Number(b.kind === 'owed_lesson') - Number(a.kind === 'owed_lesson') ||
        a.dueDate.localeCompare(b.dueDate) ||
        a.id.localeCompare(b.id),
    )
    .map((item, position) => ({ ...item, position }));
  const totalMinor = items.reduce((total, item) => total + item.outstandingMinor, 0);
  const version = createHash('sha256')
    .update(
      JSON.stringify(items.map((item) => [item.kind, item.id, item.outstandingMinor])),
    )
    .digest('hex');
  return { items, totalMinor, version };
}

/**
 * Applies a received payment to the items it was for, in quote order, each
 * up to what is still outstanding now. Anything left (an item was paid or
 * voided in the meantime) stays with the family as credit and is shown to
 * staff to reconcile; it is never silently kept (REQ-026).
 */
export function applyPaymentToItems(
  paidMinor: number,
  items: ReadonlyArray<{
    position: number;
    quotedMinor: number;
    outstandingMinor: number;
  }>,
) {
  let remaining = paidMinor;
  const applied = [...items]
    .sort((a, b) => a.position - b.position)
    .map((item) => {
      const amount = Math.max(
        0,
        Math.min(remaining, item.quotedMinor, item.outstandingMinor),
      );
      remaining -= amount;
      return { position: item.position, appliedMinor: amount };
    });
  return { applied, unappliedMinor: remaining };
}

/** First day of a YYYY-MM-DD date's month, shifted by whole months. */
export function monthStart(date: string, addMonths = 0) {
  const [year, month] = date.split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) + addMonths;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** What the monthly run should do on a given local date (REQ-012, REQ-013). */
export function monthlyRunDue(
  today: string,
  settings: { noticeWindowDays: number; completionCutoffDays: number },
) {
  const nextMonth = monthStart(today, 1);
  const thisMonth = monthStart(today);
  return {
    /** Top-ups for next month are issued the notice window before the 1st. */
    topUpMonth:
      today >= addDays(nextMonth, -settings.noticeWindowDays) ? nextMonth : null,
    /** Last month's bills wait for the completion cutoff, so auto-confirm has run. */
    billMonth:
      today >= addDays(thisMonth, settings.completionCutoffDays)
        ? monthStart(today, -1)
        : null,
  };
}
