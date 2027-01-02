import type { PrismaClient } from '@prisma/client';
import { isAwayOn, studentPricingOn } from './class-pay-share';
import { getLocalDate } from '@iconicedu/utils';
import type { TutoringPaymentOption } from '@iconicedu/shared-types';
import type { UpcomingLesson } from './billing-documents-plan';
import { familyPricingForBooked } from './family-currency';
import {
  isPastLesson,
  paymentOptionOn,
  readPaymentOptionChanges,
} from './payment-option-schedule';
import type { LessonPriceSnapshot } from './lesson-charge-plan';
import { familyPayableMinor } from './effective-lesson-quote';
import {
  listScheduledOccurrences,
  priceEnrolledLesson,
  type OccurrenceLister,
} from './lesson-charge.reader';
import { enrollmentTermsOn, readEnrollmentChanges } from './lesson-change-terms';
import { payOn, type PayModels } from './tutor-pay-fx';

interface CreditEnrollment {
  id: string;
  paymentOption: TutoringPaymentOption;
  classroomId: string;
  learnerProfileId: string;
  tutorProfileId: string;
  subjectId: string;
  gradeId: string | null;
  agreedHourlyMinor: number | null;
  billingFamilyId: string;
  /** The hold's currency: lessons bill in it until a currency change (ADR-035). */
  currency: string;
  billingStartDate: Date;
  pricedAt: Date;
  policySnapshot: { billingTimezone?: string; baseMinutes?: number };
  quote: { pricing?: Array<{ startAt: string; snapshot: LessonPriceSnapshot }> };
}

/**
 * The lesson-credit lessons a family account has scheduled between two
 * instants, each priced as its charge will be and with the credit already
 * reserved for it (TASK-009). Lessons before an enrollment's billing start
 * are left out, as they are never charged.
 */
export async function readUpcomingCreditLessons(
  prisma: Pick<
    PrismaClient,
    | '$queryRaw'
    | 'tutoringPricingSetting'
    | PayModels
    | 'tutoringAutomaticOffer'
    | 'tutoringOfferCombinationRule'
    | 'orgBillingSetting'
    | 'familyCurrencySetting'
  >,
  scope: {
    orgId: string;
    billingAccountId: string;
    familyId: string;
    currency: string;
    from: Date;
    to: Date;
    now: Date;
    /** Price pay-after lessons too (a tutor's proposal shows every price, ADR-032). */
    anyPaymentOption?: boolean;
    /**
     * ADR-045: only lessons from before the class's regular billing that use the
     * family's credit. They are otherwise left out: no top-up asks for them and no one
     * is stopped at the door, since a shortfall goes on the lessons bill.
     */
    beforeRegularBilling?: boolean;
  },
  listOccurrences: OccurrenceLister = listScheduledOccurrences,
): Promise<UpcomingLesson[]> {
  const enrollments = await prisma.$queryRaw<CreditEnrollment[]>`
    select enrollment.id, enrollment.payment_option as "paymentOption",
           enrollment.classroom_id as "classroomId",
           enrollment.learner_profile_id as "learnerProfileId",
           enrollment.tutor_profile_id as "tutorProfileId", enrollment.subject_id as "subjectId",
           enrollment.grade_id as "gradeId", enrollment.agreed_hourly_minor as "agreedHourlyMinor",
           enrollment.billing_family_id as "billingFamilyId", hold.currency,
           enrollment.billing_start_date as "billingStartDate",
           date_trunc('milliseconds', hold.created_at) + interval '1 millisecond' as "pricedAt",
           enrollment.policy_snapshot as "policySnapshot", enrollment.quote
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
     where enrollment.org_id = ${scope.orgId}::uuid
       -- TASK-016: a classroom reassigned to this family from a date counts too.
       and (enrollment.billing_family_id = ${scope.familyId}::uuid
            or exists (
              select 1 from public.tutoring_enrollment_changes change
               where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
                 and change.kind = 'billing_family'
                 and change.billing_family_id = ${scope.familyId}::uuid))
       and enrollment.status = 'active'
       and enrollment.provisioning_status = 'provisioned'
       -- ADR-035: or moved to this currency from a date; each lesson is checked below.
       and (hold.currency = ${scope.currency}
            or exists (
              select 1 from public.tutoring_enrollment_changes change
               where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
                 and change.kind = 'billing_currency' and change.currency = ${scope.currency}))
  `;
  if (!enrollments.length) return [];
  // TASK-010: a classroom's option can change on a date; each lesson is read
  // under the option on its own billing date.
  const switches = await readPaymentOptionChanges(
    prisma,
    scope.orgId,
    enrollments.map((row) => row.id),
  );
  const enrollmentChanges = await readEnrollmentChanges(
    prisma,
    scope.orgId,
    enrollments.map((row) => row.id),
  );
  const schedules = await prisma.$queryRaw<Array<{ id: string; classroomId: string }>>`
    select id, source_learning_space_id as "classroomId" from public.class_schedules
     where org_id = ${scope.orgId}::uuid and source_kind = 'class_session' and deleted_at is null
       and source_learning_space_id = any(${enrollments.map((row) => row.classroomId)}::uuid[])
  `;
  const occurrences = await listOccurrences(
    scope.orgId,
    schedules.map((row) => row.id),
    scope.from,
    scope.to,
  );
  const reservations = await prisma.$queryRaw<
    Array<{ enrollmentId: string; occurrenceKey: Date; reserved: bigint }>
  >`
    select posting.enrollment_id as "enrollmentId", posting.occurrence_key as "occurrenceKey",
           sum(line.amount)::bigint as reserved
      from public.billing_ledger_postings posting
      join public.billing_ledger_lines line on line.posting_id = posting.id
     where posting.org_id = ${scope.orgId}::uuid
       and posting.billing_account_id = ${scope.billingAccountId}::uuid
       and posting.enrollment_id is not null
       and line.bucket in ('paid_reserved', 'promo_reserved')
     group by 1, 2
  `;
  const reservedOf = new Map(
    reservations.map((row) => [
      `${row.enrollmentId}|${row.occurrenceKey.getTime()}`,
      Number(row.reserved),
    ]),
  );
  const classroomOfSchedule = new Map(schedules.map((row) => [row.id, row.classroomId]));
  const lessons: UpcomingLesson[] = [];
  for (const occurrence of occurrences) {
    if (occurrence.startAt < scope.from || occurrence.startAt >= scope.to) continue;
    // ADR-042: a family can have several children in one group class.
    for (const enrollment of enrollments.filter(
      (row) => row.classroomId === classroomOfSchedule.get(occurrence.scheduleId),
    )) {
      const timezone = enrollment.policySnapshot.billingTimezone ?? 'UTC';
      const billingDate = getLocalDate(occurrence.startAt.toISOString(), timezone);
      if (!billingDate) throw new RangeError('Invalid billing timezone');
      if (billingDate < enrollment.billingStartDate.toISOString().slice(0, 10)) continue;
      // One-to-one lessons are off the calendar while a student is away; a group's aren't.
      if (isAwayOn(enrollmentChanges.get(enrollment.id) ?? [], billingDate)) continue;
      const changes = switches.get(enrollment.id) ?? [];
      if (
        !scope.anyPaymentOption &&
        (paymentOptionOn(enrollment.paymentOption, changes, billingDate) !==
          'lesson_credit' ||
          isPastLesson(changes, billingDate) !== Boolean(scope.beforeRegularBilling))
      )
        continue;
      const terms = enrollmentTermsOn(
        enrollment,
        enrollmentChanges.get(enrollment.id) ?? [],
        billingDate,
      );
      // Lessons from a reassignment date belong to the new family (DEP-006).
      if (terms.billingFamilyId !== scope.familyId) continue;
      // ADR-035: and lessons from a currency change to that currency's account.
      if (terms.currency !== scope.currency) continue;
      const scheduledMinutes = Math.round(
        (occurrence.endAt.getTime() - occurrence.startAt.getTime()) / 60_000,
      );
      // ADR-035: lessons booked in a family currency read academy settings too.
      const familyPricing = await familyPricingForBooked(prisma, {
        orgId: scope.orgId,
        currency: scope.currency,
        lessonDates: [billingDate],
        now: scope.now,
      });
      const { snapshot } = await priceEnrolledLesson(prisma.tutoringPricingSetting, {
        familyPricing,
        pay: await payOn(prisma, {
          orgId: scope.orgId,
          tutorProfileId: terms.pricingTutorProfileId,
          billingCurrency: scope.currency,
          academyCurrency: familyPricing.academy?.currency,
          lessonDate: billingDate,
          now: scope.now,
        }),
        orgId: scope.orgId,
        currency: scope.currency,
        subjectId: terms.pricingSubjectId,
        gradeId: terms.pricingGradeId,
        agreedHourlyMinor: terms.agreedHourlyMinor,
        tutorProfileId: terms.pricingTutorProfileId,
        classroomId: enrollment.classroomId,
        pricedAt: terms.repricedAt ?? enrollment.pricedAt,
        baseMinutes: enrollment.policySnapshot.baseMinutes,
        quotePricing: terms.repricedAt ? undefined : enrollment.quote.pricing,
        startAt: occurrence.occurrenceKey,
        billingDate,
        scheduledMinutes,
        now: scope.now,
        billingFamilyId: terms.billingFamilyId,
        offers: { db: prisma, learnerProfileId: enrollment.learnerProfileId },
        student: await studentPricingOn(prisma, {
          orgId: scope.orgId,
          classroomId: enrollment.classroomId,
          enrollmentId: enrollment.id,
          learnerProfileId: enrollment.learnerProfileId,
          billingDate,
        }),
      });
      lessons.push({
        enrollmentId: enrollment.id,
        learnerProfileId: enrollment.learnerProfileId,
        classroomId: enrollment.classroomId,
        // Reservations and charges are keyed by the occurrence key.
        startAt: occurrence.occurrenceKey.toISOString(),
        billingDate,
        priceMinor: familyPayableMinor(snapshot),
        ...(snapshot.taxMinor ? { taxMinor: snapshot.taxMinor } : {}),
        reservedMinor:
          reservedOf.get(`${enrollment.id}|${occurrence.occurrenceKey.getTime()}`) ?? 0,
      });
    }
  }
  return lessons.sort((a, b) => a.startAt.localeCompare(b.startAt));
}
