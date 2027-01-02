import type { Prisma } from '@prisma/client';
import type { TutorHourlyPriceVM } from '@iconicedu/shared-types';
import type { buildEffectiveLessonQuote } from './effective-lesson-quote';
import { readClassShares } from './class-pay-share';
import { familyBillingCurrency, familyPricingFor } from './family-currency';
import { enrollmentTermsOn, readEnrollmentChanges } from './lesson-change-terms';
import { readTutorPay, type PayModels } from './tutor-pay-fx';
import { readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { readUsualPrice, type UsualPriceRequest } from './usual-price';

type Db = Pick<
  Prisma.TransactionClient,
  | '$queryRaw'
  | '$executeRaw'
  | 'tutoringPricingSetting'
  | 'orgBillingSetting'
  | 'familyCurrencySetting'
  | 'familyBillingCurrency'
  | PayModels
>;

/** ADR-043 §8: staff read and type tutor pay per hour; a rate is stored per base lesson. */
export const perHour = (amountMinor: number, baseMinutes: number) =>
  Math.round((amountMinor * 60) / baseMinutes);

/** An hour's quote, as staff see it: the family price, the tutor's pay and what's left. */
export function hourlyPriceOf(
  quote: ReturnType<typeof buildEffectiveLessonQuote> | null | undefined,
): TutorHourlyPriceVM | null {
  if (!quote) return null;
  const { tutorPayMinor, marginMinor, marginSource, payFx, tutorPayLocalMinor } =
    quote.snapshot;
  return {
    familyMinor: tutorPayMinor + marginMinor,
    tutorPayMinor,
    marginMinor,
    source: marginSource as TutorHourlyPriceVM['source'],
    paySource: quote.snapshot.tutorRateSource,
    ...(payFx
      ? {
          payCurrency: payFx.payCurrency,
          tutorPayLocalMinor,
          rate: payFx.rate,
          rateEstimated: !payFx.rateId,
        }
      : {}),
  };
}

/** One student's place in a class's billing, as `readStudentMoney` needs it. */
export interface StudentMoneyInput {
  orgId: string;
  classroomId: string;
  learnerProfileId: string;
  academyCurrency: string;
  /** Who teaches the class and what, for a student not in billing yet. */
  tutorProfileId: string | null;
  subjectId: string | null;
  baseMinutes: number;
  /** YYYY-MM-DD */
  asOf: string;
  now: Date;
}

export interface StudentMoney {
  gradeId: string | null;
  /** The currency the student's family is billed in. */
  billingCurrency: string;
  /** ADR-043 §5: what the family agreed to pay per hour; null when nothing was. */
  agreedHourlyMinor: number | null;
  /** What an hour would cost a new booking now, without any price of the class's own. */
  usualHourlyMinor: number | null;
  /** What that was read with, to read it again for another grade. */
  usualRequest: UsualPriceRequest | null;
  hourlyPrice: TutorHourlyPriceVM | null;
}

/**
 * ADR-043 §6: what one student's family pays and the tutor gets for an hour, priced as
 * their next charge will be: their grade, agreed price, currency and dated changes.
 */
export async function readStudentMoney(
  db: Db,
  input: StudentMoneyInput,
): Promise<StudentMoney> {
  const { orgId, classroomId, learnerProfileId, academyCurrency, now } = input;
  const [enrollment] = await db.$queryRaw<
    Array<{
      id: string;
      tutorProfileId: string;
      subjectId: string;
      billingFamilyId: string;
      currency: string;
      gradeId: string | null;
      agreedHourlyMinor: number | null;
      billingStartDate: string;
      pricedAt: Date;
    }>
  >`
    select enrollment.id, enrollment.tutor_profile_id as "tutorProfileId",
           enrollment.subject_id as "subjectId",
           enrollment.billing_family_id as "billingFamilyId", hold.currency,
           enrollment.grade_id as "gradeId",
           enrollment.agreed_hourly_minor as "agreedHourlyMinor",
           to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate",
           date_trunc('milliseconds', hold.created_at) + interval '1 millisecond' as "pricedAt"
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold
        on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
     where enrollment.org_id = ${orgId}::uuid
       and enrollment.classroom_id = ${classroomId}::uuid
       and enrollment.learner_profile_id = ${learnerProfileId}::uuid
     order by (enrollment.status = 'active') desc, enrollment.created_at desc
     limit 1
  `;
  const date =
    enrollment && enrollment.billingStartDate > input.asOf
      ? enrollment.billingStartDate
      : input.asOf;
  const terms = enrollment
    ? enrollmentTermsOn(
        enrollment,
        (await readEnrollmentChanges(db, orgId, [enrollment.id])).get(enrollment.id) ??
          [],
        date,
      )
    : null;
  const newcomer = terms ? null : await readNewcomer(db, input);
  const gradeId = terms?.gradeId ?? newcomer?.gradeId ?? null;
  const currency = terms?.currency ?? newcomer?.currency ?? academyCurrency;
  const share = enrollment
    ? ((
        await readClassShares(db, {
          orgId,
          classroomId,
          enrollmentId: enrollment.id,
          dates: [date],
        })
      ).get(date) ?? null)
    : null;

  const usualTutor = terms?.tutorProfileId ?? input.tutorProfileId;
  const usualSubject = terms?.subjectId ?? input.subjectId;
  const usualRequest: UsualPriceRequest | null =
    usualTutor && usualSubject
      ? {
          orgId,
          currency,
          subjectId: usualSubject,
          tutorProfileId: usualTutor,
          gradeId,
          baseMinutes: input.baseMinutes,
          lessonMinutes: 60,
          date,
          now,
          share,
        }
      : null;

  const tutorProfileId = terms?.pricingTutorProfileId ?? input.tutorProfileId;
  const subjectId = terms?.pricingSubjectId ?? input.subjectId;
  let hourlyPrice: TutorHourlyPriceVM | null = null;
  if (tutorProfileId && subjectId) {
    const quotes = await readEffectiveLessonQuotes(
      db.tutoringPricingSetting,
      {
        orgId,
        ...(await familyPricingFor(db, {
          orgId,
          currency,
          academyCurrency,
          lessonDates: [date],
          now,
        })),
        subjectId,
        gradeId: terms ? terms.pricingGradeId : gradeId,
        agreedHourlyMinor: terms?.agreedHourlyMinor ?? null,
        qualifiedTutorProfileId: tutorProfileId,
        classroomId,
        learnerProfileId,
        ...(share ? { payShares: new Map([[date, share]]) } : {}),
        // A booked class keeps the prices it was booked with; its own can change later.
        quotedAt: terms?.repricedAt ?? enrollment?.pricedAt ?? now,
        classroomSettingsAsOf: now,
        baseMinutes: input.baseMinutes,
        lessonMinutes: 60,
        pay: await readTutorPay(db, {
          orgId,
          tutorProfileId,
          billingCurrency: currency,
          academyCurrency,
          lessonDates: [date],
          now,
        }),
      },
      [date],
    );
    hourlyPrice = hourlyPriceOf(quotes.get(date));
  }
  return {
    gradeId,
    billingCurrency: currency,
    agreedHourlyMinor: terms?.agreedHourlyMinor ?? null,
    usualHourlyMinor: usualRequest
      ? (hourlyPriceOf(await readUsualPrice(db, usualRequest))?.familyMinor ?? null)
      : null,
    usualRequest,
    hourlyPrice,
  };
}

/** The grade and currency of a student who isn't in billing yet. */
async function readNewcomer(db: Db, input: StudentMoneyInput) {
  const [row] = await db.$queryRaw<
    Array<{ gradeId: string | null; familyIds: string[] }>
  >`
    select (select grade.grade_id from public.child_profile_grade_level grade
             where grade.org_id = learner.org_id and grade.profile_id = learner.id
               and grade.deleted_at is null limit 1) as "gradeId",
           array(select distinct link.family_id::text from public.family_links link
             where link.org_id = learner.org_id
               and link.child_account_id = learner.account_id
               and link.deleted_at is null
               and (link.permissions_scope is null
                 or 'billing' = any(link.permissions_scope))) as "familyIds"
      from public.profiles learner
     where learner.org_id = ${input.orgId}::uuid
       and learner.id = ${input.learnerProfileId}::uuid
  `;
  const familyIds = row?.familyIds ?? [];
  return {
    gradeId: row?.gradeId ?? null,
    currency: await familyBillingCurrency(db, {
      orgId: input.orgId,
      familyId: familyIds.length === 1 ? familyIds[0]! : null,
      academyCurrency: input.academyCurrency,
    }),
  };
}
