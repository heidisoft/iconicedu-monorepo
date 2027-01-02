import type { Prisma } from '@prisma/client';
import type { LessonPriceSnapshot } from './lesson-charge-plan';
import { enrollmentTermsOn, readEnrollmentChanges } from './lesson-change-terms';
import { priceEnrolledLesson } from './lesson-charge.reader';
import { payOn, type PayModels } from './tutor-pay-fx';
import { familyPricingForBooked } from './family-currency';
import { studentPricingOn } from './class-pay-share';

/**
 * The tutor of one lesson and what they would be paid for it, for the share a
 * forgiven late cancellation earns (#370). Pay is zero when the lesson has no
 * price on file, so a family can always cancel.
 */
export async function readLessonTutorPay(
  db: Pick<
    Prisma.TransactionClient,
    | '$queryRaw'
    | 'tutoringPricingSetting'
    | 'orgBillingSetting'
    | 'familyCurrencySetting'
    | PayModels
  >,
  input: {
    orgId: string;
    enrollmentId: string;
    lesson: { occurrenceKey: Date; startAt: Date; endAt: Date };
    /** The lesson's date in the billing timezone. */
    billingDate: string;
    now: Date;
  },
): Promise<{
  tutorProfileId: string;
  currency: string;
  tutorPayMinor: number;
  /** Set when the tutor is paid in another currency (ADR-026): the pay in that currency. */
  local?: { payCurrency: string; tutorPayMinor: number };
}> {
  const [row] = await db.$queryRaw<
    Array<{
      classroomId: string | null;
      learnerProfileId: string;
      tutorProfileId: string;
      subjectId: string;
      gradeId: string | null;
      agreedHourlyMinor: number | null;
      billingFamilyId: string;
      currency: string;
      pricedAt: Date;
      baseMinutes: number | null;
      quote: { pricing?: Array<{ startAt: string; snapshot: LessonPriceSnapshot }> };
    }>
  >`
    select enrollment.classroom_id as "classroomId",
           enrollment.learner_profile_id as "learnerProfileId",
           enrollment.tutor_profile_id as "tutorProfileId",
           enrollment.subject_id as "subjectId", enrollment.grade_id as "gradeId",
           enrollment.agreed_hourly_minor as "agreedHourlyMinor",
           enrollment.billing_family_id as "billingFamilyId", hold.currency,
           date_trunc('milliseconds', hold.created_at) + interval '1 millisecond' as "pricedAt",
           (enrollment.policy_snapshot ->> 'baseMinutes')::int as "baseMinutes", enrollment.quote
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold
        on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
     where enrollment.org_id = ${input.orgId}::uuid and enrollment.id = ${input.enrollmentId}::uuid
  `;
  if (!row) throw new Error('Classroom booking not found');
  const changes = await readEnrollmentChanges(db, input.orgId, [input.enrollmentId]);
  const terms = enrollmentTermsOn(
    row,
    changes.get(input.enrollmentId) ?? [],
    input.billingDate,
  );
  let tutorPayMinor = 0;
  let local: { payCurrency: string; tutorPayMinor: number } | undefined;
  try {
    // ADR-035: a family currency reads academy settings and its locked rate.
    const familyPricing = await familyPricingForBooked(db, {
      orgId: input.orgId,
      currency: terms.currency,
      lessonDates: [input.billingDate],
      now: input.now,
      lock: true,
    });
    const { snapshot } = await priceEnrolledLesson(db.tutoringPricingSetting, {
      familyPricing,
      // Stored like a charge, so at the month's locked rate (ADR-026).
      pay: await payOn(db, {
        orgId: input.orgId,
        tutorProfileId: terms.pricingTutorProfileId,
        billingCurrency: terms.currency,
        academyCurrency: familyPricing.academy?.currency,
        lessonDate: input.billingDate,
        now: input.now,
        lock: true,
      }),
      orgId: input.orgId,
      currency: terms.currency,
      subjectId: terms.pricingSubjectId,
      gradeId: terms.pricingGradeId,
      agreedHourlyMinor: terms.agreedHourlyMinor,
      tutorProfileId: terms.pricingTutorProfileId,
      classroomId: row.classroomId,
      pricedAt: terms.repricedAt ?? row.pricedAt,
      baseMinutes: row.baseMinutes ?? undefined,
      quotePricing: terms.repricedAt ? undefined : row.quote?.pricing,
      startAt: input.lesson.occurrenceKey,
      billingDate: input.billingDate,
      scheduledMinutes: Math.round(
        (input.lesson.endAt.getTime() - input.lesson.startAt.getTime()) / 60_000,
      ),
      now: input.now,
      billingFamilyId: terms.billingFamilyId,
      student: await studentPricingOn(db, {
        orgId: input.orgId,
        classroomId: row.classroomId,
        enrollmentId: input.enrollmentId,
        learnerProfileId: row.learnerProfileId,
        billingDate: input.billingDate,
      }),
    });
    tutorPayMinor = snapshot.tutorPayMinor;
    if (snapshot.payFx && snapshot.tutorPayLocalMinor !== undefined)
      local = {
        payCurrency: snapshot.payFx.payCurrency,
        tutorPayMinor: snapshot.tutorPayLocalMinor,
      };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return {
    tutorProfileId: terms.tutorProfileId,
    currency: terms.currency,
    tutorPayMinor,
    ...(local ? { local } : {}),
  };
}
