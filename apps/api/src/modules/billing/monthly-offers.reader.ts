import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  OfferCombinationRow,
  OfferLessonScope,
  OfferRuleRow,
} from './automatic-offers';
import { postLedgerOperation } from './credit-ledger.repository';
import {
  monthlyLessonDates,
  monthlyProgress,
  monthlySavings,
  nextMonthStart,
  type MonthlyCancellation,
  type MonthlyCharge,
  type MonthlyClass,
} from './monthly-offers';

type Db = Pick<
  PrismaClient,
  '$queryRaw' | 'tutoringAutomaticOffer' | 'tutoringOfferCombinationRule'
>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** Offer rules and combination rules published by `asOf`. */
export async function readOfferRules(db: Db, orgId: string, asOf: Date) {
  const [offers, combinations] = await Promise.all([
    db.tutoringAutomaticOffer.findMany({ where: { orgId, createdAt: { lte: asOf } } }),
    db.tutoringOfferCombinationRule.findMany({
      where: { orgId, createdAt: { lte: asOf } },
    }),
  ]);
  const rows: Array<OfferRuleRow & { minAmountMinor: number | null }> = offers.map(
    (row) => ({
      id: row.id,
      offerType: row.offerType as OfferRuleRow['offerType'],
      scope: row.scope as OfferRuleRow['scope'],
      subjectId: row.subjectId,
      tutorProfileId: row.tutorProfileId,
      classroomId: row.classroomId,
      enabled: row.enabled,
      minCount: row.minCount,
      basisPoints: row.basisPoints,
      minAmountMinor: row.minAmountMinor === null ? null : Number(row.minAmountMinor),
      label: row.label,
      effectiveFrom: isoDate(row.effectiveFrom),
    }),
  );
  const combinationRows: OfferCombinationRow[] = combinations.map((row) => ({
    id: row.id,
    mode: row.mode as OfferCombinationRow['mode'],
    capBasisPoints: row.capBasisPoints,
    effectiveFrom: isoDate(row.effectiveFrom),
  }));
  return { rows, combinations: combinationRows };
}

interface ClassRow {
  enrollmentId: string;
  learnerProfileId: string;
  subjectId: string;
  tutorProfileId: string;
  classroomId: string | null;
  billingStartDate: string;
  withdrawnFrom: string | null;
  withdrawnWithoutDate: boolean;
  weekday: string;
  /** Later weekdays after time changes, as "YYYY-MM-DD|MO". */
  weekdayChanges: string[] | null;
  /** One-off extra lessons in the month (ADR-025), as local dates. */
  extraDates: string[] | null;
}

/** Each learner's weekly classes and the cancellations that touch a month. */
export async function readMonthlyClasses(
  db: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  learnerProfileIds: readonly string[],
  month: string,
) {
  if (!learnerProfileIds.length) return new Map<string, LearnerMonth>();
  const monthEnd = nextMonthStart(month);
  const [classes, cancellations] = await Promise.all([
    db.$queryRaw<ClassRow[]>`
      select enrollment.id::text as "enrollmentId",
             enrollment.learner_profile_id::text as "learnerProfileId",
             enrollment.subject_id::text as "subjectId",
             enrollment.tutor_profile_id::text as "tutorProfileId",
             enrollment.classroom_id::text as "classroomId",
             to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate",
             to_char(withdrawal.effective_from, 'YYYY-MM-DD') as "withdrawnFrom",
             (enrollment.status = 'withdrawn' and withdrawal.effective_from is null)
               as "withdrawnWithoutDate",
             hold.weekday,
             (select array_agg(
                       to_char(change.effective_from, 'YYYY-MM-DD') || '|' ||
                       (array['SU','MO','TU','WE','TH','FR','SA'])[
                         extract(dow from change.new_start_at at time zone hold.tutor_timezone)::int + 1]
                       order by change.effective_from)
                from public.tutoring_enrollment_changes change
               where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
                 and change.kind = 'time' and change.new_start_at is not null
             ) as "weekdayChanges",
             (select array_agg(to_char(extra.start_at at time zone hold.tutor_timezone, 'YYYY-MM-DD'))
                from public.tutoring_extra_lessons extra
               where extra.org_id = enrollment.org_id and extra.enrollment_id = enrollment.id
                 and extra.start_at >= ${month}::date - interval '1 day'
                 and extra.start_at < ${monthEnd}::date + interval '1 day'
             ) as "extraDates"
        from public.tutoring_enrollments enrollment
        join public.booking_holds hold
          on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
        left join lateral (
          select min(change.effective_from) as effective_from
            from public.tutoring_enrollment_changes change
           where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
             and change.kind = 'withdrawal'
        ) withdrawal on true
       where enrollment.org_id = ${orgId}::uuid
         and enrollment.learner_profile_id = any(${[...learnerProfileIds]}::uuid[])
         and enrollment.billing_start_date < ${monthEnd}::date
    `,
    db.$queryRaw<Array<MonthlyCancellation & { learnerProfileId: string }>>`
      select distinct on (change.enrollment_id, change.occurrence_key)
             change.enrollment_id::text as "enrollmentId",
             enrollment.learner_profile_id::text as "learnerProfileId",
             to_char(change.scheduled_start_at at time zone hold.tutor_timezone, 'YYYY-MM-DD') as date,
             (change.kind <> 'cancellation' or change.cancellation = 'tutor'
               or change.allowance_month is not null) as "stillCounts"
        from public.tutoring_lesson_changes change
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
        join public.booking_holds hold
          on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
       where change.org_id = ${orgId}::uuid
         and enrollment.learner_profile_id = any(${[...learnerProfileIds]}::uuid[])
         and change.scheduled_start_at >= ${month}::date - interval '1 day'
         and change.scheduled_start_at < ${monthEnd}::date + interval '1 day'
       order by change.enrollment_id, change.occurrence_key, change.created_at desc
    `,
  ]);
  const result = new Map<string, LearnerMonth>();
  for (const row of classes) {
    if (row.withdrawnWithoutDate) continue;
    const entry = result.get(row.learnerProfileId) ?? {
      classes: [],
      scopes: [],
      cancellations: [],
    };
    entry.classes.push({
      enrollmentId: row.enrollmentId,
      billingStartDate: row.billingStartDate,
      withdrawnFrom: row.withdrawnFrom,
      weekdays: [
        { from: row.billingStartDate, weekday: row.weekday },
        ...(row.weekdayChanges ?? []).map((value) => {
          const [from, weekday] = value.split('|');
          return { from: from!, weekday: weekday! };
        }),
      ],
      ...(row.extraDates?.length ? { extraDates: row.extraDates } : {}),
    });
    entry.scopes.push({
      subjectId: row.subjectId,
      tutorProfileId: row.tutorProfileId,
      classroomId: row.classroomId,
    });
    result.set(row.learnerProfileId, entry);
  }
  for (const { learnerProfileId, ...change } of cancellations)
    result.get(learnerProfileId)?.cancellations.push(change);
  return result;
}

export interface LearnerMonth {
  classes: MonthlyClass[];
  scopes: OfferLessonScope[];
  cancellations: MonthlyCancellation[];
}

/** For the family: where each child stands this month (ADR-024). */
export async function readMonthlyProgress(
  db: Db,
  input: {
    orgId: string;
    learnerProfileIds: readonly string[];
    today: string;
    now: Date;
  },
) {
  const { rows } = await readOfferRules(db, input.orgId, input.now);
  if (!rows.some((row) => row.offerType === 'monthly_lessons')) return new Map();
  const month = `${input.today.slice(0, 7)}-01`;
  const months = await readMonthlyClasses(
    db,
    input.orgId,
    input.learnerProfileIds,
    month,
  );
  const progress = new Map<string, NonNullable<ReturnType<typeof monthlyProgress>>>();
  for (const [learnerProfileId, entry] of months) {
    const found = monthlyProgress({ rows, ...entry, today: input.today });
    if (found) progress.set(learnerProfileId, found);
  }
  return progress;
}

interface ChargeRow {
  learnerProfileId: string;
  subjectId: string;
  tutorProfileId: string;
  classroomId: string | null;
  billingDate: string;
  paidMinor: number;
  undiscountedMinor: number;
  offerMinor: number;
}

/**
 * Pays one billing account's monthly-lessons savings for a finished month, as
 * refundable paid credit (ADR-024). Runs before the month's bill, so a
 * pay-after family's saving is taken off that bill. Each saving is recorded
 * once and never taken back. Returns the number of savings paid.
 */
export async function settleMonthlyOffers(
  prisma: PrismaClient,
  account: { id: string; orgId: string; currency: string },
  month: string,
  now: Date,
) {
  const { rows, combinations } = await readOfferRules(prisma, account.orgId, now);
  if (!rows.some((row) => row.offerType === 'monthly_lessons')) return 0;
  const monthEnd = nextMonthStart(month);
  const charges = await prisma.$queryRaw<ChargeRow[]>`
    with current_charge as (
      select distinct on (enrollment_id, occurrence_key) *
        from public.lesson_charges
       where org_id = ${account.orgId}::uuid and billing_account_id = ${account.id}::uuid
         and billing_date >= ${month}::date and billing_date < ${monthEnd}::date
       order by enrollment_id, occurrence_key, version desc
    )
    select charge.learner_profile_id::text as "learnerProfileId",
           enrollment.subject_id::text as "subjectId",
           charge.tutor_profile_id::text as "tutorProfileId",
           charge.classroom_id::text as "classroomId",
           to_char(charge.billing_date, 'YYYY-MM-DD') as "billingDate",
           (charge.family_price_minor + charge.tax_minor)::int as "paidMinor",
           coalesce((charge.pricing->>'tutorPayMinor')::int, 0)
             + coalesce((charge.pricing->>'marginMinor')::int, 0) as "undiscountedMinor",
           coalesce((
             select sum((discount->>'discountMinor')::int)
               from jsonb_array_elements(coalesce(charge.pricing->'discounts', '[]'::jsonb)) discount
              where discount->>'scope' = 'offer'
           ), 0)::int as "offerMinor"
      from current_charge charge
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = charge.org_id and enrollment.id = charge.enrollment_id
     where charge.outcome = 'billable'
  `;
  if (!charges.length) return 0;
  const learnerIds = [...new Set(charges.map((charge) => charge.learnerProfileId))];
  const months = await readMonthlyClasses(prisma, account.orgId, learnerIds, month);
  let paid = 0;
  for (const learnerProfileId of learnerIds) {
    const entry = months.get(learnerProfileId);
    const lessonsCounted = entry
      ? monthlyLessonDates(entry.classes, entry.cancellations, month).length
      : 0;
    const savings = monthlySavings({
      rows,
      combinations,
      month,
      lessonsCounted,
      charges: charges
        .filter((charge) => charge.learnerProfileId === learnerProfileId)
        .map(
          (charge): MonthlyCharge => ({
            ...charge,
            appliedOfferBasisPoints: charge.undiscountedMinor
              ? Math.round((charge.offerMinor * 10_000) / charge.undiscountedMinor)
              : 0,
          }),
        ),
    });
    for (const saving of savings) {
      const done = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const existing = await tx.tutoringOfferSettlement.findUnique({
          where: {
            orgId_offerId_billingAccountId_learnerProfileId_month: {
              orgId: account.orgId,
              offerId: saving.offerId,
              billingAccountId: account.id,
              learnerProfileId,
              month: new Date(`${month}T00:00:00.000Z`),
            },
          },
          select: { id: true },
        });
        if (existing) return false;
        const posting = await postLedgerOperation(tx, {
          orgId: account.orgId,
          billingAccountId: account.id,
          operationKey: `monthly-offer:${account.id}:${learnerProfileId}:${month}:${saving.offerId}`,
          operation: {
            type: 'staff_adjustment',
            credit: 'paid',
            deltaMinor: saving.savingMinor,
          },
          actor: { kind: 'system', id: null },
          reason: `${saving.label}: ${lessonsCounted} lessons in ${month.slice(0, 7)}`,
          requestSource: 'monthly-offer-settlement',
        });
        await tx.tutoringOfferSettlement.create({
          data: {
            orgId: account.orgId,
            offerId: saving.offerId,
            billingAccountId: account.id,
            learnerProfileId,
            month: new Date(`${month}T00:00:00.000Z`),
            lessonsCounted,
            basisPoints: saving.basisPoints,
            savingMinor: BigInt(saving.savingMinor),
            currency: account.currency,
            postingId: posting.postingId,
          },
        });
        return true;
      });
      if (done) paid += 1;
    }
  }
  return paid;
}
