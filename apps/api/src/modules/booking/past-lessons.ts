import type { Prisma } from '@prisma/client';
import { getLocalDate } from '@iconicedu/utils';
import type {
  PastLessonStatus,
  PastLessonVM,
  PastLessonsBlocker,
  PastLessonsPayment,
  PastLessonsStudentVM,
} from '@iconicedu/shared-types';
import {
  addDays,
  monthStart,
} from '@iconicedu/api/modules/billing/billing-documents-plan';
import { readBalances } from '@iconicedu/api/modules/billing/credit-ledger.repository';
import {
  readLessonEvaluation,
  type LessonEvaluation,
  type ScheduledOccurrence,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { chargeTotalMinor } from '@iconicedu/api/modules/billing/lesson-charge-plan';
import { familiesAwaitingPastLessons } from '@iconicedu/api/modules/billing/lesson-inputs';
import type { FxLookup } from '@iconicedu/api/modules/billing/tutor-pay-fx';

/** A student whose past lessons are about to be billed. The enrollment is already saved. */
export interface PastLessonsStudent {
  enrollmentId: string;
  learnerProfileId: string;
  learnerName: string | null;
  familyId: string;
  currency: string;
  payment: PastLessonsPayment;
  /** Credit entered in this step, not posted yet. */
  creditMinor: number;
}

/**
 * The month a past lesson's bill is for, and the first day it is prepared. Bills are
 * made for last month only, so an older lesson joins it; once that bill exists, it joins
 * this month's.
 */
export function billForPastLesson(input: {
  billingDate: string;
  today: string;
  completionCutoffDays: number;
  lastMonthBilled: boolean;
}) {
  const thisMonth = monthStart(input.today);
  const lastMonth = monthStart(input.today, -1);
  let month = monthStart(input.billingDate);
  if (month < thisMonth) month = input.lastMonthBilled ? thisMonth : lastMonth;
  const prepared = addDays(monthStart(month, 1), input.completionCutoffDays);
  return {
    month: month.slice(0, 7),
    preparedFrom: prepared < input.today ? input.today : prepared,
  };
}

function statusOf(evaluation: LessonEvaluation, startAt: Date, now: Date) {
  switch (evaluation.outcome.status) {
    case 'billable':
      return 'charged';
    case 'on_hold':
      return 'on_hold';
    case 'waiting':
      return startAt > now ? 'upcoming' : 'unanswered';
    default:
      return 'not_charged';
  }
}

const OPEN: readonly PastLessonStatus[] = ['on_hold', 'unanswered', 'upcoming'];

/**
 * ADR-045 §4: what each past lesson will be charged, read with the same code that charges
 * it, and what has to be fixed first. Run it in the transaction that saves the
 * enrollments, so prices and class shares are the ones the sweep will see.
 */
export async function reviewPastLessons(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    learningSpaceId: string;
    billingStartDate: string;
    regularBillingFrom: string;
    today: string;
    timezone: string;
    completionCutoffDays: number;
    occurrences: readonly ScheduledOccurrence[];
    students: readonly PastLessonsStudent[];
    /** Staff said recorded payment link payments were for something else. */
    pastPaymentsReviewed: boolean;
    now: Date;
    fxLookup?: FxLookup;
  },
): Promise<{
  lessons: PastLessonVM[];
  students: PastLessonsStudentVM[];
  blockers: PastLessonsBlocker[];
}> {
  const { orgId, now } = input;
  const lessons: PastLessonVM[] = [];
  const blockers: PastLessonsBlocker[] = [];
  const students: PastLessonsStudentVM[] = [];
  const needed = new Map<string, number>();
  const otherTutors = await confirmingTutors(tx, input);
  const accountKey = (student: PastLessonsStudent) =>
    `${student.familyId}|${student.currency}`;

  for (const student of input.students) {
    const block = (code: PastLessonsBlocker['code'], message: string) =>
      blockers.push({ code, learnerProfileId: student.learnerProfileId, message });
    const lastMonthBilled = await lastMonthHasBill(tx, orgId, student, input.today);
    const unpriced: string[] = [];
    const wrongTutor: string[] = [];
    const totals: PastLessonsStudentVM = {
      learnerProfileId: student.learnerProfileId,
      learnerName: student.learnerName,
      currency: student.currency,
      payment: student.payment,
      chargedCount: 0,
      chargedMinor: 0,
      tutorPayMinor: 0,
      openCount: 0,
      openMinor: 0,
      bills: [],
    };
    for (const occurrence of input.occurrences) {
      const scope = {
        orgId,
        enrollmentId: student.enrollmentId,
        scheduleId: occurrence.scheduleId,
        occurrenceKey: occurrence.occurrenceKey,
      };
      const read = (estimateOpen: boolean) =>
        readLessonEvaluation(tx, scope, now, async () => occurrence, input.fxLookup, {
          estimateOpen,
        });
      let evaluation: LessonEvaluation | null;
      let priced = true;
      try {
        evaluation = await read(true);
      } catch (error) {
        // Thrown when no price or tutor rate covers the lesson's date.
        if (!(error instanceof RangeError)) throw error;
        priced = false;
        evaluation = null;
      }
      const startAt = occurrence.startAt;
      const lesson = {
        learnerProfileId: student.learnerProfileId,
        learnerName: student.learnerName,
        startAt: startAt.toISOString(),
      };
      if (!priced) {
        // Which date it is billed on is known without its price.
        const billingDate =
          getLocalDate(startAt.toISOString(), input.timezone) ??
          startAt.toISOString().slice(0, 10);
        unpriced.push(billingDate);
        lessons.push({
          ...lesson,
          billingDate,
          status: startAt > now ? 'upcoming' : 'unanswered',
          priceMinor: null,
          tutorPayMinor: null,
        });
        continue;
      }
      if (!evaluation || !evaluation.pastLesson) continue;
      if (evaluation.billingDate < input.billingStartDate) continue;
      const price = evaluation.price ?? evaluation.estimate ?? null;
      const status = statusOf(evaluation, startAt, now);
      const amount = price ? chargeTotalMinor(price) : 0;
      lessons.push({
        ...lesson,
        billingDate: evaluation.billingDate,
        status,
        priceMinor: price ? amount : null,
        tutorPayMinor: price?.tutorPayMinor ?? null,
      });
      const confirmed = otherTutors.get(
        `${occurrence.scheduleId}|${occurrence.occurrenceKey.getTime()}`,
      );
      if (
        confirmed &&
        !confirmed.has(evaluation.enrollment.tutorProfileId) &&
        (status === 'charged' || status === 'unanswered')
      )
        wrongTutor.push(evaluation.billingDate);
      if (status === 'charged') {
        totals.chargedCount += 1;
        totals.chargedMinor += amount;
        totals.tutorPayMinor += price?.tutorPayMinor ?? 0;
      } else if (OPEN.includes(status)) {
        totals.openCount += 1;
        totals.openMinor += amount;
      }
      if (student.payment === 'credit' && (status === 'charged' || OPEN.includes(status)))
        needed.set(accountKey(student), (needed.get(accountKey(student)) ?? 0) + amount);
      if (student.payment === 'bill' && status === 'charged') {
        const bill = billForPastLesson({
          billingDate: evaluation.billingDate,
          today: input.today,
          completionCutoffDays: input.completionCutoffDays,
          lastMonthBilled,
        });
        const same = totals.bills.find((row) => row.month === bill.month);
        if (same) {
          same.lessons += 1;
          same.totalMinor += amount;
        } else totals.bills.push({ ...bill, lessons: 1, totalMinor: amount });
      }
    }
    if (unpriced.length)
      block(
        'no_price',
        `No price or tutor rate covers ${dates(unpriced)}. Add one that starts on or before ${unpriced[0]}.`,
      );
    if (wrongTutor.length)
      block(
        'other_tutor',
        `Another tutor taught ${dates(wrongTutor)}, so the pay would go to the wrong person. Bill lessons from a later date, or put that tutor on the class first.`,
      );
    if (
      student.payment === 'bill' &&
      !input.pastPaymentsReviewed &&
      (await hasLinkPayment(tx, input, student))
    )
      block(
        'payment_link',
        'A recorded payment link payment covers part of this time. Choose Already paid, or confirm it was for something else.',
      );
    totals.bills.sort((a, b) => a.month.localeCompare(b.month));
    students.push(totals);
  }

  if (needed.size) {
    // Credit another class of the family still has to use is not free for this one.
    const awaiting = await familiesAwaitingPastLessons(tx, orgId, input.learningSpaceId);
    for (const [key, amount] of needed) {
      const siblings = input.students.filter((student) => accountKey(student) === key);
      const { familyId, currency, learnerProfileId } = siblings[0]!;
      const account = await tx.familyBillingAccount.findFirst({
        where: { orgId, familyId, currency },
        select: { id: true },
      });
      const balances = account ? await readBalances(tx, account.id) : null;
      const onHand =
        balances && !awaiting.has(familyId)
          ? balances.paid_available + balances.promo_available
          : 0;
      const entered = siblings.reduce((sum, student) => sum + student.creditMinor, 0);
      if (onHand + entered < amount)
        blockers.push({
          code: 'credit_short',
          learnerProfileId,
          message:
            'The family’s credit is less than these lessons cost, counting the ones not confirmed yet. Enter what they paid, or choose Bill them: the credit then comes off the bill.',
        });
    }
  }
  lessons.sort((a, b) => a.startAt.localeCompare(b.startAt));
  return { lessons, students, blockers };
}

function dates(list: readonly string[]) {
  const shown = list.slice(0, 5).join(', ');
  return list.length > 5 ? `${shown} and ${list.length - 5} more` : shown;
}

/** The tutors who confirmed each lesson, by schedule and occurrence. */
async function confirmingTutors(
  tx: Prisma.TransactionClient,
  input: { orgId: string; occurrences: readonly ScheduledOccurrence[] },
) {
  const byLesson = new Map<string, Set<string>>();
  if (!input.occurrences.length) return byLesson;
  const keys = input.occurrences.map((row) => row.occurrenceKey.getTime());
  const rows = await tx.$queryRaw<
    Array<{ scheduleId: string; occurrenceKey: Date; profileId: string }>
  >`
    select completion.schedule_id as "scheduleId",
           completion.occurrence_key as "occurrenceKey",
           completion.profile_id as "profileId"
      from public.class_session_completions completion
      join public.profiles tutor
        on tutor.org_id = completion.org_id and tutor.id = completion.profile_id
     where completion.org_id = ${input.orgId}::uuid and completion.deleted_at is null
       and completion.status in ('confirmed', 'auto_confirmed') and tutor.kind = 'educator'
       and completion.schedule_id = any(${[...new Set(input.occurrences.map((row) => row.scheduleId))]}::uuid[])
       and completion.occurrence_key between ${new Date(Math.min(...keys))}::timestamptz
                                         and ${new Date(Math.max(...keys))}::timestamptz
  `;
  for (const row of rows) {
    const key = `${row.scheduleId}|${row.occurrenceKey.getTime()}`;
    byLesson.set(key, (byLesson.get(key) ?? new Set<string>()).add(row.profileId));
  }
  return byLesson;
}

async function lastMonthHasBill(
  tx: Prisma.TransactionClient,
  orgId: string,
  student: PastLessonsStudent,
  today: string,
) {
  const [bill] = await tx.$queryRaw<Array<{ id: string }>>`
    select document.id from public.billing_documents document
      join public.family_billing_accounts account on account.id = document.billing_account_id
     where document.org_id = ${orgId}::uuid and account.family_id = ${student.familyId}::uuid
       and account.currency = ${student.currency}
       and document.generation_key =
           'bill:' || account.id::text || ':' || ${monthStart(today, -1)}
     limit 1
  `;
  return Boolean(bill);
}

/**
 * A payment link payment recorded as used for lessons in this time. The part kept as
 * credit doesn't count: it comes off the bill by itself.
 */
async function hasLinkPayment(
  tx: Prisma.TransactionClient,
  input: { orgId: string; learningSpaceId: string; billingStartDate: string },
  student: PastLessonsStudent,
) {
  const [payment] = await tx.$queryRaw<Array<{ id: string }>>`
    select id from public.legacy_stripe_payments
     where org_id = ${input.orgId}::uuid and family_id = ${student.familyId}::uuid
       and (classroom_id is null or classroom_id = ${input.learningSpaceId}::uuid)
       and historical_minor > 0
       and coalesce(covered_until, paid_on) >= ${input.billingStartDate}::date
     limit 1
  `;
  return Boolean(payment);
}
