import type { PrismaClient } from '@prisma/client';
import {
  buildClassSchedulesByIds,
  expandRecurringEvents,
} from '@iconicedu/live-sessions-core';
import { getLocalDate } from '@iconicedu/utils';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  resolveLessonBillingOutcome,
  type LessonBillingOutcome,
  type StaffResolution,
} from './lesson-billing-outcome';
import {
  lessTutorShare,
  priceLessonCharge,
  rebaseTutorPay,
  type LessonChargePrice,
  type LessonPriceSnapshot,
} from './lesson-charge-plan';
import { guardianProfileIdsOf, holdsLesson } from './lesson-answers';
import {
  isPastLesson,
  paymentOptionOn,
  readPaymentOptionChanges,
} from './payment-option-schedule';
import { readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { isAwayOn, studentPricingOn } from './class-pay-share';
import type { ClassPayShare } from './lesson-price';
import { withCurrentAdjustments } from './effective-lesson-quote';
import {
  billingToPayMinor,
  readTutorPay,
  type FxLookup,
  type PayFx,
} from './tutor-pay-fx';
import { familyPricingForBooked, type FamilyPricing } from './family-currency';
import {
  offerRulesOf,
  readOffersForDates,
  type OfferDb,
} from './automatic-offers.reader';
import {
  enrollmentTermsOn,
  readEnrollmentChanges,
  readLessonChanges,
  standingCancellation,
} from './lesson-change-terms';

const UNDO_WINDOW_MS = 60_000;

export interface LessonScope {
  orgId: string;
  enrollmentId: string;
  scheduleId: string;
  occurrenceKey: Date;
}

/** Finds one scheduled occurrence; null when it was cancelled or never existed. */
export type OccurrenceLookup = (
  orgId: string,
  scheduleId: string,
  occurrenceKey: Date,
) => Promise<{ endAt: Date; startAt?: Date } | null>;

/** The default lookup expands the classroom schedule through the shared builder. */
const DAY_MS = 24 * 60 * 60_000;

/** A schedule occurrence: its key is the original start, even when rescheduled. */
export interface ScheduledOccurrence {
  scheduleId: string;
  occurrenceKey: Date;
  startAt: Date;
  endAt: Date;
}

/** Lists the scheduled (not cancelled) occurrences of schedules between two instants. */
export type OccurrenceLister = (
  orgId: string,
  scheduleIds: string[],
  from: Date,
  to: Date,
) => Promise<ScheduledOccurrence[]>;

/** The default lister expands schedules through the shared builder. */
export const listScheduledOccurrences: OccurrenceLister = async (
  orgId,
  scheduleIds,
  from,
  to,
) => {
  if (!scheduleIds.length) return [];
  const schedules = await buildClassSchedulesByIds(
    createSupabaseServiceClient(),
    orgId,
    scheduleIds,
    { strict: true },
  );
  return expandRecurringEvents(schedules, from, to, 'UTC').flatMap((occurrence) => {
    if (occurrence.status === 'cancelled') return [];
    const [scheduleId, key] = occurrence.ids.id.split('__');
    const occurrenceKey = new Date(key ?? occurrence.startAt);
    if (!scheduleId || !Number.isFinite(occurrenceKey.getTime())) return [];
    return [
      {
        scheduleId,
        occurrenceKey,
        startAt: new Date(occurrence.startAt),
        endAt: new Date(occurrence.endAt),
      },
    ];
  });
};

/**
 * Finds one occurrence by its key: its original start, even when it was moved.
 * Listers select by the new start, and a family can move a lesson two weeks (a
 * make-up 60 days, staff any distance), so a lesson missing near its original
 * time is looked for far from it before it counts as off the calendar.
 */
export async function findOccurrenceByKey(
  listOccurrences: OccurrenceLister,
  orgId: string,
  scheduleIds: string[],
  occurrenceKey: Date,
): Promise<ScheduledOccurrence | null> {
  const key = occurrenceKey.getTime();
  for (const days of [8, 366]) {
    const occurrences = await listOccurrences(
      orgId,
      scheduleIds,
      new Date(key - days * DAY_MS),
      new Date(key + days * DAY_MS),
    );
    const match = occurrences.find(
      (occurrence) => occurrence.occurrenceKey.getTime() === key,
    );
    if (match) return match;
  }
  return null;
}

/** The default lookup for one lesson's billing. */
export const lookupScheduledOccurrence: OccurrenceLookup = async (
  orgId,
  scheduleId,
  occurrenceKey,
) => {
  const match = await findOccurrenceByKey(
    listScheduledOccurrences,
    orgId,
    [scheduleId],
    occurrenceKey,
  );
  return match ? { endAt: match.endAt, startAt: match.startAt } : null;
};

interface EnrollmentRow {
  id: string;
  orgId: string;
  classroomId: string | null;
  learnerProfileId: string;
  tutorProfileId: string;
  /** More than one student can be in the class (ADR-042). */
  isGroup?: boolean;
  subjectId: string;
  /** ADR-043: the grade and hourly price the class was booked at. */
  gradeId: string | null;
  agreedHourlyMinor: number | null;
  billingFamilyId: string;
  paymentOption: 'lesson_credit' | 'pay_after';
  billingStartDate: Date;
  pricedAt: Date;
  currency: string;
  policySnapshot: {
    billingTimezone?: string;
    baseMinutes?: number;
    lateCancellationBillable?: boolean;
    noShowBillable?: boolean;
    shortLessonPolicy?: 'cover_up' | 'prorate';
  };
  quote: { pricing?: Array<{ startAt: string; snapshot: LessonPriceSnapshot }> };
}

/**
 * The price record for one enrolled lesson: the booking quote's for lessons it
 * priced, otherwise the rates locked at booking (REQ-019) with classroom
 * overrides staff have added since. Shared by lesson charges and top-ups so
 * families are asked for and charged the same amount.
 */
export async function priceEnrolledLesson(
  reader: Pick<PrismaClient['tutoringPricingSetting'], 'findMany'>,
  input: {
    orgId: string;
    currency: string;
    subjectId: string;
    /** ADR-043: from `enrollmentTermsOn`, like the tutor and subject. */
    gradeId: string | null;
    agreedHourlyMinor: number | null;
    tutorProfileId: string;
    classroomId: string | null;
    pricedAt: Date;
    baseMinutes?: number;
    quotePricing?: Array<{ startAt: string; snapshot: LessonPriceSnapshot }>;
    startAt: Date;
    billingDate: string;
    scheduledMinutes: number;
    now: Date;
    /** The billing family charged, so its family discounts apply (REQ-014). */
    billingFamilyId?: string;
    /**
     * Automatic offers (ADR-023) for what the family pays. Leave out where only
     * tutor pay matters: offers never change it.
     */
    offers?: { db: OfferDb; learnerProfileId: string };
    /**
     * ADR-042: the enrolled student, whose own prices in the class apply, and their
     * share of the tutor's pay that day, from `readClassShares`.
     */
    student: { learnerProfileId: string; share: ClassPayShare | null };
    /**
     * How the tutor is paid on `billingDate`, from `readTutorPay` (ADR-026):
     * null in the billing currency. Charges pass a locked month rate.
     */
    pay: PayFx | null;
    /**
     * ADR-035 phase 3: the lesson is billed in a family currency other than the
     * academy's, from `familyPricingForBooked`.
     */
    familyPricing?: FamilyPricing;
  },
): Promise<{ snapshot: LessonPriceSnapshot; pricing: Record<string, unknown> }> {
  const quoted = input.quotePricing?.find(
    (entry) => Date.parse(entry.startAt) === input.startAt.getTime(),
  );
  const offerRules = input.offers
    ? offerRulesOf(
        await readOffersForDates(
          input.offers.db,
          {
            orgId: input.orgId,
            learnerProfileId: input.offers.learnerProfileId,
            billingFamilyId: input.billingFamilyId,
            lesson: {
              subjectId: input.subjectId,
              tutorProfileId: input.tutorProfileId,
              classroomId: input.classroomId,
            },
            settingsAsOf: input.now,
          },
          [input.billingDate],
        ),
      )
    : undefined;
  const quotes = await readEffectiveLessonQuotes(
    reader,
    {
      orgId: input.orgId,
      currency: input.currency,
      subjectId: input.subjectId,
      gradeId: input.gradeId,
      agreedHourlyMinor: input.agreedHourlyMinor,
      qualifiedTutorProfileId: input.tutorProfileId,
      classroomId: input.classroomId ?? undefined,
      learnerProfileId: input.student.learnerProfileId,
      ...(input.student.share
        ? { payShares: new Map([[input.billingDate, input.student.share]]) }
        : {}),
      quotedAt: input.pricedAt,
      classroomSettingsAsOf: input.now,
      billingFamilyId: input.billingFamilyId,
      offerRules,
      baseMinutes: input.baseMinutes ?? input.scheduledMinutes,
      lessonMinutes: input.scheduledMinutes,
      pay: new Map([[input.billingDate, input.pay]]),
      ...(input.familyPricing?.academy
        ? {
            academy: input.familyPricing.academy,
            roundingStepMinor: input.familyPricing.roundingStepMinor,
          }
        : {}),
    },
    [input.billingDate],
  );
  const effective = quotes.get(input.billingDate);
  // A quote priced in another pay currency than the tutor's now is stale (ADR-026).
  const sameCurrency =
    (quoted?.snapshot.payFx?.payCurrency ?? input.currency) ===
    (input.pay?.payCurrency ?? input.currency);
  if (
    quoted &&
    sameCurrency &&
    quoted.snapshot.lessonMinutes === input.scheduledMinutes
  ) {
    // The booking quote keeps its locked rate, margin and introductory offer; discounts
    // and tax in effect now apply from their dates (REQ-014, REQ-017). A tutor paid
    // in another currency is paid at the lesson month's rate (ADR-026).
    const quotedSnapshot = input.pay
      ? rebaseTutorPay(quoted.snapshot, input.pay)
      : quoted.snapshot;
    const snapshot = effective
      ? withCurrentAdjustments(quotedSnapshot, effective.snapshot)
      : quotedSnapshot;
    return { snapshot, pricing: { source: 'booking_quote', ...snapshot } };
  }
  if (!effective) throw new RangeError(`No price for the lesson on ${input.billingDate}`);
  const snapshot = effective.snapshot as LessonPriceSnapshot;
  return {
    snapshot,
    pricing: { source: 'effective_settings', version: effective.version, ...snapshot },
  };
}

export interface LessonEvaluation {
  cancelled?: boolean;
  scope: LessonScope;
  enrollment: Omit<
    EnrollmentRow,
    | 'quote'
    | 'policySnapshot'
    | 'pricedAt'
    | 'subjectId'
    | 'gradeId'
    | 'agreedHourlyMinor'
  >;
  billingDate: string;
  /** ADR-045: from before the class's regular billing, so it never becomes owed credit. */
  pastLesson: boolean;
  scheduledMinutes: number;
  outcome: LessonBillingOutcome | { status: 'not_scheduled' };
  price: LessonChargePrice | null;
  pricing: Record<string, unknown>;
  /** With `estimateOpen`: what a lesson with no final answer yet would cost in full. */
  estimate?: LessonChargePrice;
  /** Newest completion or resolution change this evaluation saw. */
  inputsSeenAt: Date | null;
  /** When to look again because an undo window is still open. */
  nextCheckAt: Date | null;
}

/**
 * Gathers everything one lesson's billing outcome depends on, outside any
 * transaction (it calls the schedule builder). The apply step locks and
 * writes; a completion that changes in between is newer than `inputsSeenAt`,
 * so the next sweep evaluates the lesson again.
 */
export async function readLessonEvaluation(
  prisma: Pick<
    PrismaClient,
    | '$queryRaw'
    | 'classSessionCompletion'
    | 'sessionAttendanceProposal'
    | 'lessonBillingResolution'
    | 'tutoringPricingSetting'
    | 'tutoringAutomaticOffer'
    | 'tutoringOfferCombinationRule'
    | 'orgBillingSetting'
    | 'tutorPayCurrency'
    | 'tutorPayFxRate'
    | 'fxRate'
    | 'orgFxRate'
    | 'familyCurrencySetting'
  >,
  scope: LessonScope,
  now: Date,
  lookupOccurrence: OccurrenceLookup = lookupScheduledOccurrence,
  /** Today's exchange rate, to lock a pay month that has none yet (ADR-026). */
  fxLookup?: FxLookup,
  /** Also price a lesson nobody settled yet, for a preview (ADR-045). */
  options: { estimateOpen?: boolean } = {},
): Promise<LessonEvaluation | null> {
  const [enrollment] = await prisma.$queryRaw<EnrollmentRow[]>`
    select enrollment.id, enrollment.org_id as "orgId", enrollment.classroom_id as "classroomId",
           enrollment.learner_profile_id as "learnerProfileId",
           enrollment.tutor_profile_id as "tutorProfileId", enrollment.subject_id as "subjectId",
           enrollment.grade_id as "gradeId",
           enrollment.agreed_hourly_minor as "agreedHourlyMinor",
           enrollment.billing_family_id as "billingFamilyId",
           enrollment.payment_option as "paymentOption",
           enrollment.billing_start_date as "billingStartDate",
           -- Prices were quoted when the hold was made. Postgres keeps microseconds
           -- and Date keeps milliseconds, so round up to include that instant.
           date_trunc('milliseconds', hold.created_at) + interval '1 millisecond' as "pricedAt",
           hold.currency,
           enrollment.policy_snapshot as "policySnapshot", enrollment.quote,
           (select space.kind <> 'one_on_one' from public.learning_spaces space
             where space.org_id = enrollment.org_id
               and space.id = enrollment.classroom_id) as "isGroup"
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold
        on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
      join public.class_schedules schedule
        on schedule.org_id = enrollment.org_id
       and schedule.source_learning_space_id = enrollment.classroom_id
     where enrollment.org_id = ${scope.orgId}::uuid
       and enrollment.id = ${scope.enrollmentId}::uuid
       and schedule.id = ${scope.scheduleId}::uuid
       and schedule.deleted_at is null
  `;
  if (!enrollment) return null;
  const {
    quote,
    policySnapshot: policy,
    pricedAt,
    subjectId,
    gradeId,
    agreedHourlyMinor,
    ...enrollmentVM
  } = enrollment;
  // TASK-014: a cancelled lesson is off the calendar, so it is billed from the
  // times the cancellation recorded, under the policy it snapshotted.
  const lessonChanges = await readLessonChanges(prisma, scope);
  const cancelled = standingCancellation(lessonChanges);
  const occurrence = cancelled
    ? { startAt: cancelled.startAt, endAt: cancelled.endAt }
    : await lookupOccurrence(scope.orgId, scope.scheduleId, scope.occurrenceKey);
  // A rescheduled lesson is billed on the date it actually takes place.
  const billingDate = getLocalDate(
    (occurrence?.startAt ?? scope.occurrenceKey).toISOString(),
    policy.billingTimezone ?? 'UTC',
  );
  if (!billingDate) throw new RangeError('Invalid billing timezone');
  // TASK-010: the lesson is charged under the option in force on its date.
  const switches = await readPaymentOptionChanges(prisma, scope.orgId, [enrollment.id]);
  const optionChanges = switches.get(enrollment.id) ?? [];
  enrollmentVM.paymentOption = paymentOptionOn(
    enrollmentVM.paymentOption,
    optionChanges,
    billingDate,
  );
  // TASK-016: the tutor, family and rate in force on the lesson's date.
  const enrollmentChanges =
    (await readEnrollmentChanges(prisma, scope.orgId, [enrollment.id])).get(
      enrollment.id,
    ) ?? [];
  const terms = enrollmentTermsOn(
    {
      tutorProfileId: enrollment.tutorProfileId,
      subjectId,
      billingFamilyId: enrollment.billingFamilyId,
      currency: enrollment.currency,
      gradeId,
      agreedHourlyMinor,
    },
    enrollmentChanges,
    billingDate,
  );
  enrollmentVM.tutorProfileId = terms.tutorProfileId;
  enrollmentVM.billingFamilyId = terms.billingFamilyId;
  // ADR-035: a currency change moves the lesson to that currency's account.
  enrollmentVM.currency = terms.currency;
  const base = {
    cancelled: Boolean(cancelled),
    scope,
    enrollment: enrollmentVM,
    billingDate,
    pastLesson: isPastLesson(optionChanges, billingDate),
    price: null,
    pricing: {},
  };
  if (!occurrence) {
    return {
      ...base,
      scheduledMinutes: 1,
      outcome: { status: 'not_scheduled' },
      inputsSeenAt: null,
      nextCheckAt: null,
    };
  }
  const scheduledMinutes = Math.round(
    (occurrence.endAt.getTime() - (occurrence.startAt ?? scope.occurrenceKey).getTime()) /
      60_000,
  );

  const guardianIds = await guardianProfileIdsOf(
    prisma,
    scope.orgId,
    enrollment.learnerProfileId,
  );
  const [completions, resolution, undone, attendanceAnswer] = await Promise.all([
    prisma.classSessionCompletion.findMany({
      where: {
        orgId: scope.orgId,
        scheduleId: scope.scheduleId,
        occurrenceKey: scope.occurrenceKey,
        profileId: {
          in: [enrollment.learnerProfileId, terms.tutorProfileId, ...guardianIds],
        },
        deletedAt: null,
      },
      select: {
        status: true,
        resolvedAt: true,
        verifiedMinutes: true,
        disputedAt: true,
        updatedAt: true,
      },
    }),
    prisma.lessonBillingResolution.findFirst({
      where: {
        orgId: scope.orgId,
        enrollmentId: scope.enrollmentId,
        occurrenceKey: scope.occurrenceKey,
        undoneAt: null,
      },
      orderBy: { createdAt: 'desc' },
    }),
    // Taking a decision back is a change too, or the sweep would look at it forever.
    prisma.lessonBillingResolution.findFirst({
      where: {
        orgId: scope.orgId,
        enrollmentId: scope.enrollmentId,
        occurrenceKey: scope.occurrenceKey,
        undoneAt: { not: null },
      },
      orderBy: { undoneAt: 'desc' },
      select: { undoneAt: true },
    }),
    prisma.sessionAttendanceProposal.findFirst({
      where: {
        orgId: scope.orgId,
        scheduleId: scope.scheduleId,
        occurrenceKey: scope.occurrenceKey,
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  const staffResolution: StaffResolution | undefined = resolution
    ? {
        resolvedAt: resolution.createdAt,
        decision:
          resolution.decision === 'delivered'
            ? { kind: 'delivered', verifiedMinutes: resolution.verifiedMinutes ?? 0 }
            : {
                kind: resolution.decision as
                  | 'teacher_absent'
                  | 'did_not_happen'
                  | 'student_absent'
                  | 'not_billable',
              },
      }
    : undefined;

  // ADR-042: a group class goes on while one student is paused or after they leave.
  const away = enrollment.isGroup && isAwayOn(enrollmentChanges, billingDate);
  const outcome: LessonBillingOutcome = away
    ? { status: 'outside_billing' }
    : resolveLessonBillingOutcome({
        billingDate,
        billingStartDate: enrollment.billingStartDate.toISOString().slice(0, 10),
        scheduledMinutes,
        now,
        completions,
        attendanceAnsweredAt:
          attendanceAnswer && holdsLesson(attendanceAnswer, scope.enrollmentId)
            ? attendanceAnswer.createdAt
            : undefined,
        shortLessonPolicy: policy.shortLessonPolicy ?? 'cover_up',
        lateCancellationBillable:
          (policy.lateCancellationBillable ?? false) && !cancelled?.covered,
        noShowBillable: policy.noShowBillable ?? false,
        staffResolution,
        cancellation: cancelled?.cancellation,
      });

  const seen = [
    ...completions.map((row) => row.updatedAt.getTime()),
    ...(resolution ? [resolution.createdAt.getTime()] : []),
    ...(undone?.undoneAt ? [undone.undoneAt.getTime()] : []),
    ...(attendanceAnswer ? [attendanceAnswer.createdAt.getTime()] : []),
    ...lessonChanges.map((change) => change.createdAt.getTime()),
  ];
  // An undo window still open: come back just after it closes.
  const windowEnds = [
    ...completions.flatMap((row) =>
      (row.status === 'confirmed' || row.status === 'auto_confirmed') && row.resolvedAt
        ? [row.resolvedAt.getTime() + UNDO_WINDOW_MS + 1_000]
        : [],
    ),
    ...(resolution ? [resolution.createdAt.getTime() + UNDO_WINDOW_MS + 1_000] : []),
  ].filter((time) => time > now.getTime());

  const priceFor = async (chargeMinutes: number) => {
    // ADR-035: a family currency's charge also locks the month's academy rate.
    const familyPricing = await familyPricingForBooked(prisma, {
      orgId: scope.orgId,
      currency: enrollmentVM.currency,
      lessonDates: [billingDate],
      now,
      lookup: fxLookup,
      lock: true,
    });
    // A charge always uses the lesson month's locked rate (ADR-026).
    const pay = await readTutorPay(prisma, {
      orgId: scope.orgId,
      tutorProfileId: terms.pricingTutorProfileId,
      billingCurrency: enrollmentVM.currency,
      academyCurrency: familyPricing.academy?.currency,
      lessonDates: [billingDate],
      now,
      lookup: fxLookup,
      lock: true,
    });
    const priced = await priceEnrolledLesson(prisma.tutoringPricingSetting, {
      familyPricing,
      pay: pay.get(billingDate) ?? null,
      orgId: scope.orgId,
      currency: enrollmentVM.currency,
      subjectId: terms.pricingSubjectId,
      gradeId: terms.pricingGradeId,
      agreedHourlyMinor: terms.agreedHourlyMinor,
      tutorProfileId: terms.pricingTutorProfileId,
      classroomId: enrollment.classroomId,
      // A new rate staff applied prices from settings as of then, not the quote.
      pricedAt: terms.repricedAt ?? pricedAt,
      baseMinutes: policy.baseMinutes,
      quotePricing: terms.repricedAt ? undefined : quote.pricing,
      startAt: scope.occurrenceKey,
      billingDate,
      scheduledMinutes,
      now,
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
    let pricing = priced.pricing;
    let price = priceLessonCharge(priced.snapshot, chargeMinutes);
    // #370: the tutor already earned part of this lesson when it was cancelled late.
    const shareMinor = lessonChanges
      .filter((change) => change.tutorShareProfileId === terms.tutorProfileId)
      .reduce((total, change) => total + (change.tutorShareMinor ?? 0), 0);
    if (shareMinor > 0) {
      price = lessTutorShare(price, shareMinor);
      pricing = { ...pricing, lateCancelShareMinor: shareMinor };
    }
    price = withAcademyMargin(price, enrollmentVM.currency, familyPricing, billingDate);
    return { price, pricing };
  };
  const charged =
    outcome.status === 'billable' ? await priceFor(outcome.chargeMinutes) : null;
  const open =
    options.estimateOpen &&
    (outcome.status === 'waiting' || outcome.status === 'on_hold');

  return {
    ...base,
    scheduledMinutes,
    outcome,
    price: charged?.price ?? null,
    pricing: charged?.pricing ?? {},
    ...(open ? { estimate: (await priceFor(scheduledMinutes)).price } : {}),
    inputsSeenAt: seen.length ? new Date(Math.max(...seen)) : null,
    nextCheckAt:
      outcome.status === 'waiting' && windowEnds.length
        ? new Date(Math.max(...windowEnds))
        : null,
  };
}

/**
 * ADR-035 phase 3: a charge in a family currency keeps its margin in the
 * academy currency at the lesson month's locked rate, for reports. Unchanged
 * in the academy currency, or while the month has no locked rate.
 */
export function withAcademyMargin(
  price: LessonChargePrice,
  currency: string,
  familyPricing: FamilyPricing,
  billingDate: string,
): LessonChargePrice {
  const academy = familyPricing.academy;
  const fx = academy?.fx.get(billingDate);
  if (!academy || !fx?.rate || !fx.rateId) return price;
  return {
    ...price,
    academyCurrency: academy.currency,
    academyFxRateId: fx.rateId,
    marginAcademyMinor: billingToPayMinor(
      price.marginMinor,
      currency,
      academy.currency,
      fx.rate,
    ),
  };
}
