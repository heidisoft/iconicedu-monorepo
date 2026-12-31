import type { Prisma } from '@prisma/client';
import type { TutorPayTiming } from '@iconicedu/shared-types';
import { enqueueProfileBillingNotice } from './billing-notice-event';
import { coverUpAmounts } from './tutor-earnings-plan';

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;

export const DEFAULT_COVER_UP_DEADLINE_DAYS = 30;

/**
 * The pay timing in force for one lesson (TASK-030, ALT-016): a classroom
 * override, then a tutor override, then the tenant default, each the newest
 * effective on the lesson's billing date. The most specific setting wins.
 */
export async function resolvePayTiming(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  scope: {
    orgId: string;
    tutorProfileId: string;
    classroomId: string | null;
    billingDate: string;
  },
): Promise<TutorPayTiming> {
  const [row] = await db.$queryRaw<Array<{ payTiming: TutorPayTiming | null }>>`
    select coalesce(
      (select pay_timing from public.tutor_pay_timing_overrides
        where org_id = ${scope.orgId}::uuid and classroom_id = ${scope.classroomId}::uuid
          and effective_from <= ${scope.billingDate}::date
        order by effective_from desc, created_at desc limit 1),
      (select pay_timing from public.tutor_pay_timing_overrides
        where org_id = ${scope.orgId}::uuid and tutor_profile_id = ${scope.tutorProfileId}::uuid
          and effective_from <= ${scope.billingDate}::date
        order by effective_from desc, created_at desc limit 1),
      (select tutor_pay_timing from public.org_billing_settings
        where org_id = ${scope.orgId}::uuid and effective_from <= ${scope.billingDate}::date
        order by effective_from desc limit 1)
    ) as "payTiming"
  `;
  return row?.payTiming ?? 'on_delivery';
}

/**
 * Keeps a lesson's cover-up in step with its newest charge, in the charge's
 * transaction (TASK-030). A short lesson under the cover-up policy owes the
 * missing minutes; a later outcome without them cancels a cover-up that has
 * not been delivered. A confirmed or credited cover-up is never changed.
 */
export async function recordLessonCoverUp(
  db: Db,
  charge: {
    id: string;
    orgId: string;
    enrollmentId: string;
    occurrenceKey: Date;
    tutorProfileId: string;
    currency: string;
    billingDate: string;
    outcome: string;
    chargeMinutes: number;
    coverUpMinutes: number;
    tutorPayMinor: number;
    familyPriceMinor: number;
  },
) {
  if (charge.outcome !== 'billable' || charge.coverUpMinutes <= 0) {
    await db.$executeRaw`
      update public.lesson_cover_ups
         set status = 'cancelled', updated_at = now(),
             resolution_note = 'The lesson outcome no longer owes a cover-up'
       where org_id = ${charge.orgId}::uuid and enrollment_id = ${charge.enrollmentId}::uuid
         and occurrence_key = ${charge.occurrenceKey}::timestamptz
         and status in ('owed', 'scheduled')
    `;
    return;
  }
  const amounts = coverUpAmounts({
    tutorPayMinor: charge.tutorPayMinor,
    familyPriceMinor: charge.familyPriceMinor,
    chargeMinutes: charge.chargeMinutes,
    missingMinutes: charge.coverUpMinutes,
  });
  await db.$executeRaw`
    insert into public.lesson_cover_ups
      (org_id, enrollment_id, occurrence_key, original_lesson_charge_id,
       original_tutor_profile_id, covering_tutor_profile_id, currency, missing_minutes,
       owed_pay_minor, family_share_minor, deadline, status)
    select ${charge.orgId}::uuid, ${charge.enrollmentId}::uuid, ${charge.occurrenceKey}::timestamptz,
           ${charge.id}::uuid, ${charge.tutorProfileId}::uuid, ${charge.tutorProfileId}::uuid,
           ${charge.currency}, ${charge.coverUpMinutes}, ${amounts.owedPayMinor},
           ${amounts.familyShareMinor},
           ${charge.billingDate}::date + coalesce(
             (enrollment.policy_snapshot ->> 'coverUpDeadlineDays')::int,
             (select setting.cover_up_deadline_days from public.org_billing_settings setting
               where setting.org_id = enrollment.org_id
                 and setting.effective_from <= ${charge.billingDate}::date
               order by setting.effective_from desc limit 1),
             ${DEFAULT_COVER_UP_DEADLINE_DAYS}),
           'owed'
      from public.tutoring_enrollments enrollment
     where enrollment.org_id = ${charge.orgId}::uuid and enrollment.id = ${charge.enrollmentId}::uuid
    on conflict (org_id, enrollment_id, occurrence_key) do update
      set original_lesson_charge_id = excluded.original_lesson_charge_id,
          original_tutor_profile_id = excluded.original_tutor_profile_id,
          covering_tutor_profile_id = case when public.lesson_cover_ups.status = 'cancelled'
            then excluded.covering_tutor_profile_id
            else public.lesson_cover_ups.covering_tutor_profile_id end,
          currency = excluded.currency,
          missing_minutes = excluded.missing_minutes,
          owed_pay_minor = excluded.owed_pay_minor,
          family_share_minor = excluded.family_share_minor,
          status = case when public.lesson_cover_ups.status = 'cancelled'
            then 'owed' else public.lesson_cover_ups.status end,
          updated_at = now()
      where public.lesson_cover_ups.status in ('owed', 'scheduled', 'cancelled')
  `;
}

/**
 * TASK-036 + TASK-031: approving a family's statement fixes the tutor pay of
 * every lesson of that month for that family. A lesson is locked once; a later
 * change to it is shown to the tutor as an adjustment in the month it happened.
 * Returns the tutors whose pay was locked, for their earnings statement.
 */
export async function lockTutorPayForDocument(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  documentId: string,
) {
  const [document] = await db.$queryRaw<
    Array<{ orgId: string; billingAccountId: string; periodMonth: Date | null }>
  >`
    select org_id as "orgId", billing_account_id as "billingAccountId",
           period_month as "periodMonth"
      from public.billing_documents where id = ${documentId}::uuid
  `;
  if (!document?.periodMonth) return [];
  return lockTutorPay(db, {
    orgId: document.orgId,
    billingAccountId: document.billingAccountId,
    periodMonth: document.periodMonth.toISOString().slice(0, 10),
    documentId,
  });
}

/**
 * TASK-031: a family month that closes with no lessons bill (lesson credit
 * only) still fixes its tutors' pay, at the same point its statement is sent.
 * The lock records the billing account instead of a document.
 */
export async function lockTutorPayForFamilyMonth(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: { orgId: string; billingAccountId: string; periodMonth: string },
) {
  return lockTutorPay(db, { ...input, documentId: null });
}

async function lockTutorPay(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: {
    orgId: string;
    billingAccountId: string;
    /** YYYY-MM-01 */
    periodMonth: string;
    documentId: string | null;
  },
) {
  const rows = await db.$queryRaw<
    Array<{ orgId: string; tutorProfileId: string; periodMonth: Date }>
  >`
    with current_charge as (
      select distinct on (charge.enrollment_id, charge.occurrence_key) charge.*
        from public.lesson_charges charge
       where charge.org_id = ${input.orgId}::uuid
         and charge.billing_account_id = ${input.billingAccountId}::uuid
         and charge.billing_date >= ${input.periodMonth}::date
         and charge.billing_date < ${input.periodMonth}::date + interval '1 month'
       order by charge.enrollment_id, charge.occurrence_key, charge.version desc
    )
    insert into public.tutor_pay_locks
      (org_id, lesson_charge_id, document_id, billing_account_id, tutor_profile_id,
       period_month, tutor_pay_minor)
    select charge.org_id, charge.id, ${input.documentId}::uuid,
           case when ${input.documentId}::uuid is null then charge.billing_account_id end,
           charge.tutor_profile_id, ${input.periodMonth}::date, charge.tutor_pay_minor
      from current_charge charge
     where charge.outcome <> 'reversed'
       and not exists (
         select 1 from public.tutor_pay_locks lock
           join public.lesson_charges locked on locked.org_id = lock.org_id
            and locked.id = lock.lesson_charge_id
          where lock.org_id = charge.org_id and locked.enrollment_id = charge.enrollment_id
            and locked.occurrence_key = charge.occurrence_key
       )
    on conflict do nothing
    returning org_id as "orgId", tutor_profile_id as "tutorProfileId",
              period_month as "periodMonth"
  `;
  const seen = new Map<
    string,
    { orgId: string; tutorProfileId: string; month: string }
  >();
  for (const row of rows) {
    const month = row.periodMonth.toISOString().slice(0, 7);
    seen.set(`${row.tutorProfileId}|${month}`, {
      orgId: row.orgId,
      tutorProfileId: row.tutorProfileId,
      month,
    });
  }
  return [...seen.values()];
}

/**
 * The monthly earnings statement notice (TASK-031): sent once per tutor and
 * month, when the first family statement with their lessons is approved. It
 * carries no amounts; the Earnings screen shows the live figures. It rides the
 * billing notice pipeline with the tutor as the only recipient.
 */
export async function enqueueTutorEarningsNotice(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: { orgId: string; tutorProfileId: string; month: string },
) {
  return enqueueProfileBillingNotice(db, {
    orgId: input.orgId,
    dedupeKey: `tutor_earnings:${input.tutorProfileId}:${input.month}`,
    source: { table: 'profiles', id: input.tutorProfileId },
    notice: {
      verb: 'billing.tutor_earnings.ready',
      recipientProfileIds: [input.tutorProfileId],
      amountMinor: null,
      currency: null,
      earningsMonth: input.month,
    },
  });
}

/**
 * Tells the tutor a payout was recorded, or that a wrong one was corrected. Called in
 * the transaction that writes it, so a payout that fails to save tells nobody.
 */
export async function enqueueTutorPayoutNotice(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: {
    orgId: string;
    payoutId: string;
    tutorProfileId: string;
    amountMinor: number;
    currency: string;
    /** YYYY-MM-DD */
    paidOn: string;
    periodMonth?: string | null;
    corrected: boolean;
  },
) {
  return enqueueProfileBillingNotice(db, {
    orgId: input.orgId,
    dedupeKey: `tutor_payout:${input.payoutId}`,
    source: { table: 'tutor_payouts', id: input.payoutId },
    notice: {
      verb: 'billing.tutor_payout.recorded',
      recipientProfileIds: [input.tutorProfileId],
      amountMinor: input.amountMinor,
      currency: input.currency,
      effectiveFrom: input.paidOn,
      changeKind: input.corrected ? 'corrected' : 'recorded',
      // Earnings lists every payout, so this only chooses the month it opens on.
      earningsMonth: input.periodMonth ?? input.paidOn.slice(0, 7),
    },
  });
}

/** Locks tutor pay for an approved statement and tells each tutor once a month. */
export async function lockTutorPayAndNotify(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  source: string | { orgId: string; billingAccountId: string; periodMonth: string },
) {
  const locked =
    typeof source === 'string'
      ? await lockTutorPayForDocument(db, source)
      : await lockTutorPayForFamilyMonth(db, source);
  for (const item of locked) await enqueueTutorEarningsNotice(db, item);
  return locked;
}
