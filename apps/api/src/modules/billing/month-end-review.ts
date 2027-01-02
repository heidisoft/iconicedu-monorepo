import type { Prisma } from '@prisma/client';
import type { MonthEndReviewFlag } from '@iconicedu/shared-types';

/**
 * Days a drafted lessons bill waits for staff review before unflagged bills
 * are sent automatically (TASK-036, REQ-025). Flagged bills never auto-send.
 */
export const MONTH_END_REVIEW_DAYS = 3;
/** A bill this much larger than the family's last one is worth a look. */
export const LARGE_CHANGE_RATIO = 1.5;

export interface ReviewFacts {
  kind: string;
  subtotalMinor: number;
  adjustmentLines: number;
  /** ADR-045: lessons on the bill from before the class's regular billing. */
  pastLessonLines: number;
  lessonsOnHold: number;
  lessonsWaiting: number;
  previousSubtotalMinor: number | null;
}

/**
 * Why a drafted bill needs a person (TASK-036). Flags are read live, so a lesson
 * resolved during the window clears its flag without regenerating the bill.
 *
 * - `lessons_on_hold`: a lesson in the month is disputed or waiting for staff,
 *   so the bill may be missing or charging it wrongly.
 * - `lessons_waiting`: a lesson's outcome is not final yet (undo window open).
 * - `adjustments` / `credit_note`: the bill corrects an earlier one.
 * - `first_bill`: the family's first lessons bill.
 * - `past_lessons`: lessons from before the class's regular billing (ADR-045). A
 *   person always approves these, even when the academy sends bills automatically.
 * - `large_change`: much larger than their last bill.
 */
export function reviewFlags(facts: ReviewFacts): MonthEndReviewFlag[] {
  const flags: MonthEndReviewFlag[] = [];
  if (facts.lessonsOnHold > 0) flags.push('lessons_on_hold');
  if (facts.lessonsWaiting > 0) flags.push('lessons_waiting');
  if (facts.kind === 'credit_note') flags.push('credit_note');
  else if (facts.adjustmentLines > 0) flags.push('adjustments');
  if (facts.pastLessonLines > 0) flags.push('past_lessons');
  if (facts.previousSubtotalMinor === null) flags.push('first_bill');
  else if (
    facts.previousSubtotalMinor > 0 &&
    facts.subtotalMinor > facts.previousSubtotalMinor * LARGE_CHANGE_RATIO
  )
    flags.push('large_change');
  return flags;
}

/** Whether the review window of a draft created on `createdOn` has ended by `today`. */
export function reviewWindowEnded(createdOn: string, today: string) {
  const end = new Date(
    Date.parse(`${createdOn}T00:00:00Z`) + MONTH_END_REVIEW_DAYS * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  return today >= end;
}

/** The live facts behind a draft's flags. */
export async function readReviewFacts(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  documentId: string,
): Promise<ReviewFacts> {
  const [row] = await db.$queryRaw<
    Array<{
      kind: string;
      subtotalMinor: bigint;
      adjustmentLines: bigint;
      pastLessonLines: bigint;
      lessonsOnHold: bigint;
      lessonsWaiting: bigint;
      previousSubtotalMinor: bigint | null;
    }>
  >`
    with document as (
      select * from public.billing_documents where id = ${documentId}::uuid
    ),
    account as (
      select account.* from public.family_billing_accounts account
        join document on document.billing_account_id = account.id
    ),
    month_states as (
      select state.status
        from public.lesson_billing_states state
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = state.org_id and enrollment.id = state.enrollment_id
        join account on account.org_id = enrollment.org_id
         and account.family_id = enrollment.billing_family_id
        join document on true
       -- A day either side covers every billing timezone; a flag is advice, so
       -- an extra one at the month edge is safer than a missed one.
       where state.occurrence_key < document.period_month + interval '1 month 1 day'
         and state.occurrence_key >= document.period_month - interval '1 day'
    )
    select document.kind, document.subtotal_minor as "subtotalMinor",
           (select count(*) from public.billing_document_lines line
             where line.document_id = document.id and line.line_kind = 'adjustment')
             as "adjustmentLines",
           (select count(*) from public.billing_document_lines line
              join public.lesson_charges charge on charge.id = line.lesson_charge_id
              join public.tutoring_enrollments enrollment
                on enrollment.org_id = charge.org_id and enrollment.id = charge.enrollment_id
             where line.document_id = document.id and line.line_kind = 'lesson'
               and charge.billing_date < enrollment.regular_billing_from)
             as "pastLessonLines",
           (select count(*) from month_states where status = 'on_hold') as "lessonsOnHold",
           (select count(*) from month_states where status = 'waiting') as "lessonsWaiting",
           (select previous.subtotal_minor from public.billing_documents previous
             where previous.billing_account_id = document.billing_account_id
               and previous.kind = 'lessons_bill' and previous.status in ('issued', 'paid')
               and previous.period_month < document.period_month
             order by previous.period_month desc limit 1) as "previousSubtotalMinor"
      from document
  `;
  if (!row) throw new RangeError('Document not found');
  return {
    kind: row.kind,
    subtotalMinor: Number(row.subtotalMinor),
    adjustmentLines: Number(row.adjustmentLines),
    pastLessonLines: Number(row.pastLessonLines),
    lessonsOnHold: Number(row.lessonsOnHold),
    lessonsWaiting: Number(row.lessonsWaiting),
    previousSubtotalMinor:
      row.previousSubtotalMinor === null ? null : Number(row.previousSubtotalMinor),
  };
}
