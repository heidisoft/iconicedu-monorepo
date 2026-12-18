import { Prisma, type PrismaClient } from '@prisma/client';
import { getLocalDate } from '@iconicedu/utils';
import type { TutorPayTiming } from '@iconicedu/shared-types';
import {
  listScheduledOccurrences,
  priceEnrolledLesson,
  type OccurrenceLister,
} from './lesson-charge.reader';
import type { LessonPriceSnapshot } from './lesson-charge-plan';
import type {
  EarningChargeFact,
  EarningCoverUpFact,
  EarningFacts,
  EarningLateCancelFact,
  EarningLockFact,
  EarningOccurrenceFact,
} from './tutor-earnings-plan';
import { resolvePayTiming } from './tutor-pay.repository';
import { payOn, type PayModels } from './tutor-pay-fx';

type Reader = Pick<PrismaClient, '$queryRaw' | 'tutoringPricingSetting' | PayModels>;

/** First day of a YYYY-MM month, `offset` months on. */
export function monthStartDate(month: string, offset = 0) {
  const [year, monthIndex] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, monthIndex - 1 + offset, 1)).toISOString().slice(0, 10);
}

export function isMonth(value: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

const NOT_PAID_REASONS: Record<string, string> = {
  teacher_absent: 'Marked teacher absent',
  did_not_happen: 'The lesson did not happen',
  student_absent: 'Learner absent; not billable under the policy',
  not_billable: 'Staff marked it not billable',
};

/**
 * The family has paid for this charge (on-collection pay, ALT-016): nothing to
 * pay, paid from credit in full, on a paid bill, or paid as an owed lesson.
 * Only this yes/no ever reaches a tutor.
 */
function familyPaidSql(alias: string) {
  const c = Prisma.raw(alias);
  return Prisma.sql`(
    (${c}.family_price_minor + ${c}.tax_minor) = 0
    or (${c}.payment_option = 'lesson_credit' and ${c}.owed_minor = 0)
    or exists (
      select 1 from public.billing_document_lines line
        join public.billing_documents document on document.id = line.document_id
       where line.lesson_charge_id = ${c}.id and document.status = 'paid')
    or exists (
      select 1 from public.family_payment_items item
        join public.family_payments payment on payment.id = item.payment_id
       where item.lesson_charge_id = ${c}.id and payment.status = 'paid')
  )`;
}

function namesSql(charge: string, enrollment: string) {
  const c = Prisma.raw(charge);
  const e = Prisma.raw(enrollment);
  return Prisma.sql`
    (select coalesce(nullif(learner.display_name, ''), learner.first_name)
       from public.profiles learner where learner.id = ${e}.learner_profile_id) as "learnerName",
    (select subject.subject from public.org_subject_catalog subject
      where subject.org_id = ${e}.org_id and subject.id = ${e}.subject_id) as "subjectName",
    (select room.title from public.learning_spaces room where room.id = ${c}.classroom_id) as "classroomTitle"
  `;
}

export interface EarningsSettings {
  billingTimezone: string;
  tutorsSeeFamilyPrice: boolean;
}

export async function readEarningsSettings(
  prisma: Pick<PrismaClient, 'orgBillingSetting'>,
  orgId: string,
  now: Date,
): Promise<EarningsSettings> {
  const setting = await prisma.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: now } },
    orderBy: { effectiveFrom: 'desc' },
    select: { billingTimezone: true, tutorsSeeFamilyPrice: true },
  });
  return {
    billingTimezone: setting?.billingTimezone ?? 'UTC',
    tutorsSeeFamilyPrice: setting?.tutorsSeeFamilyPrice ?? false,
  };
}

const lessonKey = (enrollmentId: string, occurrenceKey: Date | string) =>
  `${enrollmentId}|${new Date(occurrenceKey).toISOString()}`;

/**
 * Everything earnings are built from for the months `[fromMonth, toMonth]`,
 * for one tutor or (staff) all tutors. Charges are the same current charges
 * family bills are built from (plan §1.2); scheduled lessons are priced the
 * way their charges will be.
 */
export async function readEarningFacts(
  prisma: Reader,
  scope: {
    orgId: string;
    fromMonth: string;
    toMonth: string;
    tutorProfileId: string | null;
    timezone: string;
    now: Date;
  },
  listOccurrences: OccurrenceLister = listScheduledOccurrences,
): Promise<EarningFacts> {
  const from = monthStartDate(scope.fromMonth);
  const to = monthStartDate(scope.toMonth, 1);
  const tutor = scope.tutorProfileId;
  const localDate = (instant: Date) =>
    getLocalDate(instant.toISOString(), scope.timezone) ??
    instant.toISOString().slice(0, 10);

  const chargeRows = await prisma.$queryRaw<
    Array<
      Omit<
        EarningChargeFact,
        'tutorPayMinor' | 'familyPriceMinor' | 'notPaidReason' | 'occurrenceKey'
      > & {
        occurrenceKey: Date;
        tutorPayMinor: bigint;
        familyPriceMinor: bigint;
        decision: string | null;
      }
    >
  >`
    with current_charge as (
      select distinct on (charge.enrollment_id, charge.occurrence_key) charge.*
        from public.lesson_charges charge
       where charge.org_id = ${scope.orgId}::uuid
         and charge.billing_date >= ${from}::date and charge.billing_date < ${to}::date
       order by charge.enrollment_id, charge.occurrence_key, charge.version desc
    )
    select charge.id as "chargeId", charge.enrollment_id as "enrollmentId",
           charge.occurrence_key as "occurrenceKey",
           to_char(charge.billing_date, 'YYYY-MM-DD') as "billingDate",
           charge.outcome, charge.tutor_profile_id as "tutorProfileId", charge.currency,
           charge.scheduled_minutes as "scheduledMinutes",
           charge.charge_minutes as "chargeMinutes", charge.cover_up_minutes as "coverUpMinutes",
           charge.tutor_pay_minor as "tutorPayMinor",
           charge.family_price_minor as "familyPriceMinor",
           charge.pay_timing as "payTiming",
           ${familyPaidSql('charge')} as "familyPaid",
           (select resolution.decision from public.lesson_billing_resolutions resolution
             where resolution.org_id = charge.org_id
               and resolution.enrollment_id = charge.enrollment_id
               and resolution.occurrence_key = charge.occurrence_key
             order by resolution.created_at desc limit 1) as decision,
           ${namesSql('charge', 'enrollment')}
      from current_charge charge
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = charge.org_id and enrollment.id = charge.enrollment_id
     where (${tutor}::uuid is null or charge.tutor_profile_id = ${tutor}::uuid)
       and (charge.outcome <> 'reversed' or exists (
         select 1 from public.tutor_pay_locks lock
           join public.lesson_charges locked on locked.id = lock.lesson_charge_id
          where lock.org_id = charge.org_id and locked.enrollment_id = charge.enrollment_id
            and locked.occurrence_key = charge.occurrence_key))
  `;
  const charges: EarningChargeFact[] = chargeRows.map(({ decision, ...row }) => ({
    ...row,
    occurrenceKey: row.occurrenceKey.toISOString(),
    tutorPayMinor: Number(row.tutorPayMinor),
    familyPriceMinor: Number(row.familyPriceMinor),
    notPaidReason:
      row.outcome === 'not_billable'
        ? (decision && NOT_PAID_REASONS[decision]) || 'Cancelled or not billable'
        : null,
  }));

  const coverUpRows = await prisma.$queryRaw<
    Array<{
      id: string;
      enrollmentId: string;
      occurrenceKey: Date;
      lessonDate: string;
      originalTutorProfileId: string;
      coveringTutorProfileId: string;
      currency: string;
      missingMinutes: number;
      owedPayMinor: bigint;
      coveringPayMinor: bigint | null;
      status: EarningCoverUpFact['status'];
      deadline: string;
      scheduledFor: Date | null;
      confirmedAt: Date | null;
      payTiming: TutorPayTiming | null;
      familyPaid: boolean;
      learnerName: string | null;
      subjectName: string | null;
      classroomTitle: string | null;
    }>
  >`
    select cover.id, cover.enrollment_id as "enrollmentId", cover.occurrence_key as "occurrenceKey",
           to_char(charge.billing_date, 'YYYY-MM-DD') as "lessonDate",
           cover.original_tutor_profile_id as "originalTutorProfileId",
           cover.covering_tutor_profile_id as "coveringTutorProfileId",
           cover.currency, cover.missing_minutes as "missingMinutes",
           cover.owed_pay_minor as "owedPayMinor", cover.covering_pay_minor as "coveringPayMinor",
           cover.status, to_char(cover.deadline, 'YYYY-MM-DD') as deadline,
           cover.scheduled_for as "scheduledFor", cover.confirmed_at as "confirmedAt",
           charge.pay_timing as "payTiming", ${familyPaidSql('charge')} as "familyPaid",
           ${namesSql('charge', 'enrollment')}
      from public.lesson_cover_ups cover
      join public.lesson_charges charge
        on charge.org_id = cover.org_id and charge.id = cover.original_lesson_charge_id
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = cover.org_id and enrollment.id = cover.enrollment_id
     where cover.org_id = ${scope.orgId}::uuid
       and (${tutor}::uuid is null or cover.original_tutor_profile_id = ${tutor}::uuid
            or cover.covering_tutor_profile_id = ${tutor}::uuid)
       and (cover.status in ('owed', 'scheduled')
            or (charge.billing_date >= ${from}::date and charge.billing_date < ${to}::date)
            or (cover.confirmed_at >= ${from}::date - interval '1 day'
                and cover.confirmed_at < ${to}::date + interval '1 day'))
  `;
  const coverUps: EarningCoverUpFact[] = coverUpRows.map((row) => ({
    ...row,
    occurrenceKey: row.occurrenceKey.toISOString(),
    owedPayMinor: Number(row.owedPayMinor),
    coveringPayMinor: row.coveringPayMinor === null ? null : Number(row.coveringPayMinor),
    scheduledFor: row.scheduledFor?.toISOString() ?? null,
    confirmedOn: row.confirmedAt ? localDate(row.confirmedAt) : null,
  }));

  const lockRows = await prisma.$queryRaw<
    Array<{
      tutorProfileId: string;
      currency: string;
      learnerName: string | null;
      enrollmentId: string;
      occurrenceKey: Date;
      lockedChargeId: string;
      lockedPayMinor: bigint;
      periodMonth: string;
      currentChargeId: string;
      currentPayMinor: bigint;
      currentCreatedAt: Date;
    }>
  >`
    select lock.tutor_profile_id as "tutorProfileId", locked.currency,
           (select coalesce(nullif(learner.display_name, ''), learner.first_name)
              from public.profiles learner where learner.id = locked.learner_profile_id)
             as "learnerName",
           locked.enrollment_id as "enrollmentId", locked.occurrence_key as "occurrenceKey",
           lock.lesson_charge_id as "lockedChargeId", lock.tutor_pay_minor as "lockedPayMinor",
           to_char(lock.period_month, 'YYYY-MM') as "periodMonth",
           newest.id as "currentChargeId",
           case when newest.outcome = 'billable' then newest.tutor_pay_minor else 0 end
             as "currentPayMinor",
           newest.created_at as "currentCreatedAt"
      from public.tutor_pay_locks lock
      join public.lesson_charges locked
        on locked.org_id = lock.org_id and locked.id = lock.lesson_charge_id
      join lateral (
        select candidate.* from public.lesson_charges candidate
         where candidate.org_id = locked.org_id and candidate.enrollment_id = locked.enrollment_id
           and candidate.occurrence_key = locked.occurrence_key
         order by candidate.version desc limit 1
      ) newest on true
     where lock.org_id = ${scope.orgId}::uuid
       and (${tutor}::uuid is null or lock.tutor_profile_id = ${tutor}::uuid)
       and ((locked.billing_date >= ${from}::date and locked.billing_date < ${to}::date)
            or (newest.id <> locked.id
                and newest.created_at >= ${from}::date - interval '1 day'
                and newest.created_at < ${to}::date + interval '1 day'))
  `;
  const locks: EarningLockFact[] = lockRows.map((row) => ({
    ...row,
    occurrenceKey: row.occurrenceKey.toISOString(),
    lockedPayMinor: Number(row.lockedPayMinor),
    currentPayMinor: Number(row.currentPayMinor),
    currentWrittenOn: localDate(row.currentCreatedAt),
  }));

  const occurrences = await readOpenOccurrences(
    prisma,
    { ...scope, from, to },
    new Set([
      ...charges.map((row) => lessonKey(row.enrollmentId, row.occurrenceKey)),
      ...locks.map((row) => lessonKey(row.enrollmentId, row.occurrenceKey)),
    ]),
    listOccurrences,
  );
  const lateCancelRows = await prisma.$queryRaw<
    Array<
      Omit<EarningLateCancelFact, 'occurrenceKey' | 'payMinor'> & {
        occurrenceKey: Date;
        payMinor: bigint;
      }
    >
  >`
    select change.id as "changeId", change.enrollment_id as "enrollmentId",
           change.occurrence_key as "occurrenceKey",
           change.tutor_share_profile_id as "tutorProfileId",
           change.tutor_share_currency as currency, change.tutor_share_minor as "payMinor",
           to_char(change.tutor_share_on, 'YYYY-MM-DD') as "earnedOn",
           ${namesSql('enrollment', 'enrollment')}
      from public.tutoring_lesson_changes change
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
     where change.org_id = ${scope.orgId}::uuid and change.tutor_share_minor > 0
       and change.tutor_share_on >= ${from}::date and change.tutor_share_on < ${to}::date
       and (${tutor}::uuid is null or change.tutor_share_profile_id = ${tutor}::uuid)
  `;
  const lateCancels = lateCancelRows.map((row) => ({
    ...row,
    occurrenceKey: row.occurrenceKey.toISOString(),
    payMinor: Number(row.payMinor),
  }));
  return { charges, coverUps, locks, occurrences, lateCancels };
}

interface TutorEnrollment {
  id: string;
  classroomId: string;
  learnerProfileId: string;
  tutorProfileId: string;
  subjectId: string;
  billingStartDate: Date;
  pricedAt: Date;
  currency: string;
  policySnapshot: { billingTimezone?: string; baseMinutes?: number };
  quote: { pricing?: Array<{ startAt: string; snapshot: LessonPriceSnapshot }> };
  learnerName: string | null;
  subjectName: string | null;
  classroomTitle: string | null;
}

/** Scheduled lessons with no standing charge: still to come, or awaiting an outcome. */
async function readOpenOccurrences(
  prisma: Reader,
  scope: {
    orgId: string;
    from: string;
    to: string;
    tutorProfileId: string | null;
    now: Date;
  },
  charged: ReadonlySet<string>,
  listOccurrences: OccurrenceLister,
): Promise<EarningOccurrenceFact[]> {
  const tutor = scope.tutorProfileId;
  const enrollments = await prisma.$queryRaw<TutorEnrollment[]>`
    select enrollment.id, enrollment.classroom_id as "classroomId",
           enrollment.learner_profile_id as "learnerProfileId",
           enrollment.tutor_profile_id as "tutorProfileId", enrollment.subject_id as "subjectId",
           enrollment.billing_start_date as "billingStartDate",
           date_trunc('milliseconds', hold.created_at) + interval '1 millisecond' as "pricedAt",
           hold.currency, enrollment.policy_snapshot as "policySnapshot", enrollment.quote,
           ${namesSql('enrollment', 'enrollment')}
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
     where enrollment.org_id = ${scope.orgId}::uuid and enrollment.status = 'active'
       and enrollment.provisioning_status = 'provisioned' and enrollment.classroom_id is not null
       and (${tutor}::uuid is null or enrollment.tutor_profile_id = ${tutor}::uuid)
  `;
  if (!enrollments.length) return [];
  const schedules = await prisma.$queryRaw<Array<{ id: string; classroomId: string }>>`
    select id, source_learning_space_id as "classroomId" from public.class_schedules
     where org_id = ${scope.orgId}::uuid and source_kind = 'class_session' and deleted_at is null
       and source_learning_space_id = any(${enrollments.map((row) => row.classroomId)}::uuid[])
  `;
  const states = await prisma.$queryRaw<
    Array<{ enrollmentId: string; occurrenceKey: Date; status: string }>
  >`
    select enrollment_id as "enrollmentId", occurrence_key as "occurrenceKey", status
      from public.lesson_billing_states
     where org_id = ${scope.orgId}::uuid
       and enrollment_id = any(${enrollments.map((row) => row.id)}::uuid[])
       and occurrence_key >= ${scope.from}::date - interval '2 days'
       and occurrence_key < ${scope.to}::date + interval '2 days'
  `;
  const stateOf = new Map(
    states.map((row) => [lessonKey(row.enrollmentId, row.occurrenceKey), row.status]),
  );
  const DAY = 86_400_000;
  const occurrences = await listOccurrences(
    scope.orgId,
    schedules.map((row) => row.id),
    new Date(Date.parse(`${scope.from}T00:00:00Z`) - DAY),
    new Date(Date.parse(`${scope.to}T00:00:00Z`) + DAY),
  );
  const classroomOf = new Map(schedules.map((row) => [row.id, row.classroomId]));
  const timings = new Map<string, TutorPayTiming>();
  const result: EarningOccurrenceFact[] = [];
  for (const occurrence of occurrences) {
    const classroomId = classroomOf.get(occurrence.scheduleId);
    for (const enrollment of enrollments.filter(
      (row) => row.classroomId === classroomId,
    )) {
      const key = lessonKey(enrollment.id, occurrence.occurrenceKey);
      if (charged.has(key)) continue;
      const state = stateOf.get(key);
      if (state === 'outside_billing' || state === 'not_scheduled') continue;
      const billingDate = getLocalDate(
        occurrence.startAt.toISOString(),
        enrollment.policySnapshot.billingTimezone ?? 'UTC',
      );
      if (!billingDate || billingDate < scope.from || billingDate >= scope.to) continue;
      if (billingDate < enrollment.billingStartDate.toISOString().slice(0, 10)) continue;
      const minutes = Math.round(
        (occurrence.endAt.getTime() - occurrence.startAt.getTime()) / 60_000,
      );
      let estimatedPayMinor = 0;
      let estimatedFamilyPriceMinor = 0;
      try {
        const { snapshot } = await priceEnrolledLesson(prisma.tutoringPricingSetting, {
          pay: await payOn(prisma, {
            orgId: scope.orgId,
            tutorProfileId: enrollment.tutorProfileId,
            billingCurrency: enrollment.currency,
            lessonDate: billingDate,
            now: scope.now,
          }),
          orgId: scope.orgId,
          currency: enrollment.currency,
          subjectId: enrollment.subjectId,
          tutorProfileId: enrollment.tutorProfileId,
          classroomId: enrollment.classroomId,
          pricedAt: enrollment.pricedAt,
          baseMinutes: enrollment.policySnapshot.baseMinutes,
          quotePricing: enrollment.quote?.pricing,
          startAt: occurrence.occurrenceKey,
          billingDate,
          scheduledMinutes: minutes,
          now: scope.now,
        });
        estimatedPayMinor = snapshot.tutorPayMinor;
        estimatedFamilyPriceMinor = snapshot.familySubtotalMinor;
      } catch {
        // No price on file yet: the lesson is listed with no estimate.
      }
      const timingKey = `${enrollment.tutorProfileId}|${classroomId}|${billingDate}`;
      if (!timings.has(timingKey))
        timings.set(
          timingKey,
          await resolvePayTiming(prisma, {
            orgId: scope.orgId,
            tutorProfileId: enrollment.tutorProfileId,
            classroomId: enrollment.classroomId,
            billingDate,
          }),
        );
      result.push({
        enrollmentId: enrollment.id,
        occurrenceKey: occurrence.occurrenceKey.toISOString(),
        startAt: occurrence.startAt.toISOString(),
        billingDate,
        tutorProfileId: enrollment.tutorProfileId,
        currency: enrollment.currency,
        minutes,
        estimatedPayMinor,
        estimatedFamilyPriceMinor,
        past: occurrence.endAt.getTime() <= scope.now.getTime(),
        onHold: state === 'on_hold',
        payTiming: timings.get(timingKey)!,
        learnerName: enrollment.learnerName,
        subjectName: enrollment.subjectName,
        classroomTitle: enrollment.classroomTitle,
      });
    }
  }
  return result;
}
