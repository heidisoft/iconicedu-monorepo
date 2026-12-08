import type { Prisma } from '@prisma/client';
import { getLocalDate } from '@iconicedu/utils';
import {
  FAMILY_BILLING_NOTICE_COPY,
  type FamilyOpenItemVM,
  type FamilyStatementLearnerVM,
  type FamilyStatementVM,
  type FirstOfMonthLessonVM,
  type TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { addDays, monthStart, type OpenItem } from './billing-documents-plan';
import { enqueueBillingNotice } from './billing-notice-event';
import { readBalances } from './credit-ledger.repository';
// Used at call time only: family-billing.service imports this module's caller.
import { readOpenItems } from './family-billing.service';
import { paymentOptionOn, readPaymentOptionChanges } from './payment-option-schedule';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

export interface StatementAccount {
  id: string;
  orgId: string;
  familyId: string;
  currency: string;
}

export interface StatementEnrollment {
  enrollmentId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  learnerProfileId: string | null;
  learnerName: string | null;
  paymentOption: TutoringPaymentOption;
  status: 'active' | 'paused';
}

export interface StatementLine {
  kind: 'lessons_bill' | 'credit_top_up';
  enrollmentId: string | null;
  amountMinor: number;
  lessonCount: number;
  lessons: Array<{ startAt: string }>;
}

const MONTH_LABEL = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const DAY_LABEL = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** "December 2026" for a YYYY-MM or YYYY-MM-DD month. */
export function statementMonthLabel(month: string) {
  return MONTH_LABEL.format(new Date(`${month.slice(0, 7)}-01T00:00:00.000Z`));
}

/**
 * TASK-023 (REQ-011): the family statement for a closed month, pure. Every
 * learner and classroom on either option: the month's lessons bill lines for
 * pay-after classrooms and next month's top-up lines for lesson credit, the
 * open items Pay all due settles, the due dates and grace, what happens to
 * lessons while unpaid, and any lesson on the 1st (the day the top-up is due).
 */
export function buildFamilyStatement(input: {
  familyId: string;
  familyName: string | null;
  currency: string;
  month: string;
  timezone: string;
  gracePeriodDays: number;
  enrollments: StatementEnrollment[];
  lines: StatementLine[];
  reservedByEnrollment: Map<string, number>;
  openItems: OpenItem[];
  creditAvailableMinor: number;
}): FamilyStatementVM {
  const month = input.month.slice(0, 7);
  const nextMonth = monthStart(`${month}-01`, 1).slice(0, 7);
  const learners = new Map<string, FamilyStatementLearnerVM>();
  for (const enrollment of input.enrollments) {
    const key = enrollment.learnerProfileId ?? '';
    const learner = learners.get(key) ?? {
      learnerProfileId: enrollment.learnerProfileId,
      learnerName: enrollment.learnerName,
      classrooms: [],
    };
    const of = (kind: StatementLine['kind']) =>
      input.lines.filter(
        (line) => line.kind === kind && line.enrollmentId === enrollment.enrollmentId,
      );
    const sum = (lines: StatementLine[], field: 'amountMinor' | 'lessonCount') =>
      lines.reduce((total, line) => total + line[field], 0);
    learner.classrooms.push({
      enrollmentId: enrollment.enrollmentId,
      classroomId: enrollment.classroomId,
      classroomTitle: enrollment.classroomTitle,
      paymentOption: enrollment.paymentOption,
      status: enrollment.status,
      billedMinor: sum(of('lessons_bill'), 'amountMinor'),
      billedLessonCount: sum(of('lessons_bill'), 'lessonCount'),
      topUpMinor: sum(of('credit_top_up'), 'amountMinor'),
      topUpLessonCount: sum(of('credit_top_up'), 'lessonCount'),
      reservedCreditMinor: input.reservedByEnrollment.get(enrollment.enrollmentId) ?? 0,
    });
    learners.set(key, learner);
  }

  const firstDay = `${nextMonth}-01`;
  const firstOfMonthLessons: FirstOfMonthLessonVM[] = [];
  for (const line of input.lines.filter((row) => row.kind === 'credit_top_up'))
    for (const lesson of line.lessons) {
      const billingDate = getLocalDate(lesson.startAt, input.timezone);
      if (billingDate !== firstDay) continue;
      const enrollment = input.enrollments.find(
        (row) => row.enrollmentId === line.enrollmentId,
      );
      firstOfMonthLessons.push({
        learnerName: enrollment?.learnerName ?? null,
        classroomTitle: enrollment?.classroomTitle ?? null,
        startAt: lesson.startAt,
        billingDate,
      });
    }

  const openItems: FamilyOpenItemVM[] = [...input.openItems].sort((a, b) =>
    a.dueDate.localeCompare(b.dueDate),
  );
  const nextDueDate = openItems[0]?.dueDate ?? null;
  const options = new Set(input.enrollments.map((row) => row.paymentOption));
  const whileUnpaid = [
    ...(options.has('lesson_credit')
      ? [FAMILY_BILLING_NOTICE_COPY.whileUnpaidCredit]
      : []),
    ...(options.has('pay_after')
      ? [FAMILY_BILLING_NOTICE_COPY.whileUnpaidAfter(input.gracePeriodDays)]
      : []),
    ...firstOfMonthLessons.map((lesson) =>
      FAMILY_BILLING_NOTICE_COPY.firstOfMonth(
        lesson.learnerName,
        lesson.classroomTitle,
        DAY_LABEL.format(new Date(`${lesson.billingDate}T12:00:00.000Z`)),
      ),
    ),
  ];
  return {
    familyId: input.familyId,
    familyName: input.familyName,
    currency: input.currency,
    month,
    nextMonth,
    learners: [...learners.values()],
    openItems,
    totalDueMinor: openItems.reduce((total, item) => total + item.outstandingMinor, 0),
    creditAvailableMinor: input.creditAvailableMinor,
    nextDueDate,
    gracePeriodDays: input.gracePeriodDays,
    graceEndsOn: nextDueDate ? addDays(nextDueDate, input.gracePeriodDays) : null,
    firstOfMonthLessons,
    whileUnpaid,
  };
}

async function statementSettings(db: Db, orgId: string) {
  const [row] = await db.$queryRaw<
    Array<{ billingTimezone: string; gracePeriodDays: number }>
  >`
    select billing_timezone as "billingTimezone", grace_period_days as "gracePeriodDays"
      from public.org_billing_settings
     where org_id = ${orgId}::uuid and effective_from <= current_date
     order by effective_from desc limit 1
  `;
  return row ?? { billingTimezone: 'UTC', gracePeriodDays: 7 };
}

/** Reads everything a statement shows, for the account and closed month. */
export async function readFamilyStatement(
  db: Db,
  account: StatementAccount,
  month: string,
): Promise<FamilyStatementVM> {
  const monthDay = `${month.slice(0, 7)}-01`;
  const nextMonthDay = monthStart(monthDay, 1);
  const settings = await statementSettings(db, account.orgId);
  const booked = await db.$queryRaw<
    Array<StatementEnrollment & { familyName: string | null }>
  >`
    select enrollment.id as "enrollmentId", enrollment.classroom_id as "classroomId",
           space.title as "classroomTitle", enrollment.learner_profile_id as "learnerProfileId",
           coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
           enrollment.payment_option as "paymentOption", enrollment.status,
           family.display_name as "familyName"
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
      left join public.learning_spaces space on space.id = enrollment.classroom_id
      left join public.profiles learner on learner.id = enrollment.learner_profile_id
      left join public.families family on family.org_id = enrollment.org_id
       and family.id = enrollment.billing_family_id
     where enrollment.org_id = ${account.orgId}::uuid
       and enrollment.billing_family_id = ${account.familyId}::uuid
       and enrollment.status <> 'withdrawn' and hold.currency = ${account.currency}
     order by learner.display_name nulls last, space.title nulls last
  `;
  // TASK-010: a classroom is shown under the option its next month runs on.
  const changes = await readPaymentOptionChanges(
    db,
    account.orgId,
    booked.map((row) => row.enrollmentId),
  );
  const enrollments = booked.map(({ familyName: _familyName, ...row }) => ({
    ...row,
    paymentOption: paymentOptionOn(
      row.paymentOption,
      changes.get(row.enrollmentId) ?? [],
      nextMonthDay,
    ),
  }));
  const lines = await db.$queryRaw<
    Array<{
      kind: StatementLine['kind'];
      enrollmentId: string | null;
      amountMinor: bigint;
      lessonCount: number;
      lessons: Array<{ startAt: string }>;
    }>
  >`
    select document.kind, line.enrollment_id as "enrollmentId",
           line.amount_minor as "amountMinor", line.lesson_count as "lessonCount", line.lessons
      from public.billing_documents document
      join public.billing_document_lines line on line.document_id = document.id
     where document.org_id = ${account.orgId}::uuid
       and document.billing_account_id = ${account.id}::uuid
       and document.status in ('issued', 'paid')
       and ((document.kind = 'lessons_bill' and document.period_month = ${monthDay}::date)
         or (document.kind = 'credit_top_up' and document.period_month = ${nextMonthDay}::date))
  `;
  const reserved = await db.$queryRaw<Array<{ enrollmentId: string; reserved: bigint }>>`
    select posting.enrollment_id as "enrollmentId", sum(line.amount)::bigint as reserved
      from public.billing_ledger_postings posting
      join public.billing_ledger_lines line on line.posting_id = posting.id
     where posting.org_id = ${account.orgId}::uuid
       and posting.billing_account_id = ${account.id}::uuid
       and posting.enrollment_id is not null
       and line.bucket in ('paid_reserved', 'promo_reserved')
     group by posting.enrollment_id
  `;
  const balances = await readBalances(db, account.id);
  return buildFamilyStatement({
    familyId: account.familyId,
    familyName: booked[0]?.familyName ?? null,
    currency: account.currency,
    month: monthDay,
    timezone: settings.billingTimezone,
    gracePeriodDays: settings.gracePeriodDays,
    enrollments,
    lines: lines.map((line) => ({
      ...line,
      amountMinor: Number(line.amountMinor),
      lessons: Array.isArray(line.lessons) ? line.lessons : [],
    })),
    reservedByEnrollment: new Map(
      reserved.map((row) => [row.enrollmentId, Math.max(Number(row.reserved), 0)]),
    ),
    openItems: await readOpenItems(db, account),
    creditAvailableMinor: balances.paid_available + balances.promo_available,
  });
}

/**
 * TASK-023: the "statement ready" notice, once per family account and month,
 * with the family's total due and the open items Pay all due preselects. Sent
 * when the month's lessons bill is issued (after staff review when it is on),
 * or for a family with no bill once the completion cutoff has passed.
 */
export async function enqueueFamilyStatement(
  tx: Prisma.TransactionClient,
  account: StatementAccount,
  month: string,
) {
  const items = (await readOpenItems(tx, account)).sort((a, b) =>
    a.dueDate.localeCompare(b.dueDate),
  );
  return enqueueBillingNotice(tx, {
    orgId: account.orgId,
    familyId: account.familyId,
    verb: 'billing.statement.ready',
    dedupeKey: `billing_notice:statement:${account.id}:${month.slice(0, 7)}`,
    amountMinor: items.reduce((total, item) => total + item.outstandingMinor, 0),
    currency: account.currency,
    documentIds: items.filter((item) => item.kind === 'document').map((item) => item.id),
    dueDate: items[0]?.dueDate ?? null,
    statementMonth: statementMonthLabel(month),
  });
}

/**
 * TASK-023 (REQ-012 "Coming up"): once per family account in the notice
 * window before the 1st, next month's credit top-up (or that credit already
 * covers it) and the pay-after lessons so far this month. Replaces the
 * per-document notice for the monthly top-up.
 */
export async function enqueueComingUp(
  tx: Prisma.TransactionClient,
  account: StatementAccount,
  nextMonth: string,
) {
  const nextMonthDay = `${nextMonth.slice(0, 7)}-01`;
  const thisMonthDay = monthStart(nextMonthDay, -1);
  const [topUp] = await tx.$queryRaw<
    Array<{ id: string; totalDueMinor: bigint; dueDate: Date | null; status: string }>
  >`
    select id, total_due_minor as "totalDueMinor", due_date as "dueDate", status
      from public.billing_documents
     where org_id = ${account.orgId}::uuid and billing_account_id = ${account.id}::uuid
       and kind = 'credit_top_up' and period_month = ${nextMonthDay}::date
       and status in ('issued', 'paid')
     limit 1
  `;
  const [estimate] = await tx.$queryRaw<Array<{ total: bigint | null; count: bigint }>>`
    with current_charge as (
      select distinct on (enrollment_id, occurrence_key) *
        from public.lesson_charges
       where org_id = ${account.orgId}::uuid and billing_account_id = ${account.id}::uuid
         and billing_date >= ${thisMonthDay}::date and billing_date < ${nextMonthDay}::date
       order by enrollment_id, occurrence_key, version desc
    )
    select sum(family_price_minor)::bigint as total, count(*)::bigint as count
      from current_charge where payment_option = 'pay_after' and outcome = 'billable'
  `;
  const [payAfter] = await tx.$queryRaw<Array<{ count: bigint }>>`
    select count(*)::bigint as count from public.tutoring_enrollments enrollment
      join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
     where enrollment.org_id = ${account.orgId}::uuid
       and enrollment.billing_family_id = ${account.familyId}::uuid
       and enrollment.status <> 'withdrawn' and enrollment.payment_option = 'pay_after'
       and hold.currency = ${account.currency}
  `;
  const due = topUp?.status === 'issued' ? Number(topUp.totalDueMinor) : 0;
  // Nothing to say: no top-up for next month and no pay-after classroom.
  if (!topUp && !Number(payAfter?.count ?? 0)) return false;
  return enqueueBillingNotice(tx, {
    orgId: account.orgId,
    familyId: account.familyId,
    verb: 'billing.coming_up',
    dedupeKey: `billing_notice:coming_up:${account.id}:${nextMonth.slice(0, 7)}`,
    amountMinor: topUp ? due : null,
    currency: account.currency,
    documentId: due > 0 ? topUp!.id : null,
    documentIds: due > 0 ? [topUp!.id] : [],
    dueDate: due > 0 ? (topUp!.dueDate?.toISOString().slice(0, 10) ?? null) : null,
    estimateMinor: Number(payAfter?.count ?? 0) ? Number(estimate?.total ?? 0) : null,
  });
}
