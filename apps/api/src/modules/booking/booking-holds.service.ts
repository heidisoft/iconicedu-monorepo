import {
  familyBillingCurrency,
  familyCurrenciesFlagOn,
  familyPricingFor,
} from '@iconicedu/api/modules/billing/family-currency';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  BookingClassroomVM,
  BookingHoldVM,
  FirstCreditPurchaseOption,
  TutorCancellationTermsValues,
  TutoringPaymentOption,
  WeekdayVM,
} from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, isValidTimezone } from '@iconicedu/utils';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { readEffectiveLessonQuotes } from '@iconicedu/api/modules/billing/tutoring-pricing-reader';
import {
  appliedOffersOf,
  nextOfferForBooking,
  offerRulesOf,
  offersByDate,
  readOfferContext,
} from '@iconicedu/api/modules/billing/automatic-offers.reader';
import { enqueueBillingNotice } from '@iconicedu/api/modules/billing/billing-notice-event';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { readApprovedCancellationTerms } from '@iconicedu/api/modules/billing/tutor-cancellation-terms';
import {
  hasPastDueApproval,
  readFamilyPastDue,
  requestPastDueApproval,
} from '@iconicedu/api/modules/billing/past-due';
import {
  FAMILY_BILLING_NOTICE_COPY,
  PAST_DUE_APPROVAL_CODE,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireGuardianForFamily } from './booking-access';
import {
  policySnapshotOf,
  readBookingConfiguration,
  type BookingConfiguration,
} from './booking-configuration';
import { readTutorBookingTerms } from './tutor-booking-terms';
import { readBookingCardOffer } from './booking-card-offer';
import { bookingLockKeys, takeBookingLocks } from './booking-conflict-guard';
import { BOOKING_FUNNEL_EVENTS, BookingFunnel, rejectionCodeOf } from './booking-funnel';
import {
  readBookingLearnerContext,
  readStaffBookingLearnerContext,
} from './booking-learner-context';
import {
  DEFAULT_NEW_CLASS_NOTICE_DAYS,
  meetsNewClassNotice,
  newClassNoticeDaysOf,
} from './booking-notice';
import { readBookingOccupancy } from './booking-occupancy-reader';
import {
  bookingHorizonEnd,
  estimatePayAfter,
  payAfterTermsOf,
  lessonCreditTermsOf,
  quoteFirstPurchaseOptions,
  quoteVersionOf,
} from './booking-quote';
import {
  ClassroomProvisioningService,
  classroomOf,
} from './classroom-provisioning.service';
import { utcDay } from './booking-slots.service';
import { readTutorAvailability } from './tutor-availability-reader';
import {
  applyIntroductoryOffer,
  IntroductoryOfferUsedError,
  mayUseIntroductoryOffer,
  redeemIntroductoryOffer,
} from './introductory-offer';
import { fitsWeeklyCommitment } from './tutor-workload';
import { checkWeeklySlotCoverage } from './weekly-slot-coverage';
import {
  buildWeeklyCandidate,
  findWeeklySlotCandidates,
  lessonsFitTutorAvailability,
} from './weekly-slot-candidates';
import {
  billingDatesOf,
  priceLessons,
  slotQuoteVersion,
  type LessonPricingProvenance,
} from './weekly-slot-pricing';
import { readTutorPay } from '@iconicedu/api/modules/billing/tutor-pay-fx';
import { resolveTutorCode } from './tutor-codes';
import {
  billingAction,
  recordBillingAudit,
} from '@iconicedu/api/modules/audit/billing-audit';
import { readCardFeePolicy } from '@iconicedu/api/modules/billing/card-fee';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CreateHoldInput {
  operationKey: string;
  learnerProfileId: string;
  subjectId: string;
  tutorProfileId: string;
  firstLessonAt: string;
  quoteVersion: string;
  recurrenceWeekday: WeekdayVM;
  recurrenceLocalTime: string;
  recurrenceTimezone: string;
  billingFamilyId?: string;
  firstPurchase?: FirstCreditPurchaseOption;
  /** The tutor code the family searched with, recorded on the hold for attribution (ADR-032). */
  tutorCode?: string;
}

type HoldRow = Prisma.BookingHoldGetPayload<object>;

/**
 * ADR-032 §7: a hold made from a tutor's class offer. The offer's claims are released
 * in the hold's transaction, so the usual checks see the tutor's time as free, and the
 * hold lasts as long as the offer would have, so choosing a child never loses the time.
 */
export interface ClassOfferHold {
  offerId: string;
  familyId: string;
  expiresAt: Date;
}

interface HoldQuote {
  lessons: BookingHoldVM['lessons'];
  introductoryOffer: BookingHoldVM['introductoryOffer'];
  /** ADR-023; absent on holds without offers. */
  offers?: BookingHoldVM['offers'];
  nextOffer?: BookingHoldVM['nextOffer'];
  firstPurchaseOptions: BookingHoldVM['firstPurchaseOptions'];
  payAfterEstimate: BookingHoldVM['payAfterEstimate'];
  /** Absent on holds created before terms were versioned; those must be held again. */
  payAfterTerms?: BookingHoldVM['payAfterTerms'];
  /** Absent on holds created before lesson-credit terms were versioned. */
  lessonCreditTerms?: BookingHoldVM['lessonCreditTerms'];
  skippedForClosure: Array<{ startAt: string; endAt: string }>;
  slotQuoteVersion: string;
  policy: ReturnType<typeof policySnapshotOf>;
  /** Private: the rate and margin settings behind each lesson price. Never sent to families. */
  pricing?: LessonPricingProvenance[];
}

/** Postgres exclusion violations surface differently through Prisma's raw and adapter paths. */
export function isExclusionViolation(error: unknown) {
  const candidate = error as {
    code?: string;
    meta?: { code?: string };
    cause?: { code?: string };
    message?: string;
  };
  return (
    candidate?.code === '23P01' ||
    candidate?.meta?.code === '23P01' ||
    candidate?.cause?.code === '23P01' ||
    /booking_occurrence_claims_(tutor|learner)_overlap/.test(candidate?.message ?? '')
  );
}

/** REQ-023: a pay-after booking confirmed by staff with the family's consent. */
interface StaffConsent {
  staffAccountId: string;
  payingGuardianAccountId: string;
  /** How and when the guardian agreed (for example, by phone at 10:05). */
  consentNote: string;
  /** TASK-023: staff approving a guardian's own acceptance while past due. */
  pastDueApproval?: boolean;
}

/** The guardian named by staff must manage billing for the hold's family. */
async function requireBillingGuardian(
  tx: Prisma.TransactionClient,
  orgId: string,
  familyId: string,
  guardianAccountId: string,
) {
  const [guardian] = await tx.$queryRaw<Array<{ id: string }>>`
    select guardian.id from public.accounts guardian
      join public.family_links link on link.org_id = guardian.org_id
       and link.guardian_account_id = guardian.id and link.deleted_at is null
       and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
     where guardian.org_id = ${orgId}::uuid and guardian.id = ${guardianAccountId}::uuid
       and link.family_id = ${familyId}::uuid and guardian.deleted_at is null
       and guardian.status = 'active'
     limit 1
  `;
  if (!guardian)
    throw new BadRequestException({
      code: 'paying_guardian_invalid',
      message: 'The paying guardian must manage billing for that family.',
    });
  return guardian.id;
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function introductoryOfferUsed() {
  return new ConflictException({
    code: 'introductory_offer_used',
    message: 'This learner has already used this introductory offer.',
  });
}

export function toHoldVM(
  hold: HoldRow,
  enrollmentId: string | null = null,
  classroom: BookingClassroomVM | null = null,
): BookingHoldVM {
  const quote = hold.quote as unknown as HoldQuote;
  return {
    holdId: hold.id,
    status: hold.status as BookingHoldVM['status'],
    expiresAt: hold.expiresAt.toISOString(),
    paymentOption: hold.paymentOption as TutoringPaymentOption,
    currency: hold.currency,
    quoteVersion: hold.quoteVersion,
    lessons: quote.lessons,
    introductoryOffer: quote.introductoryOffer ?? null,
    ...(quote.offers?.length ? { offers: quote.offers } : {}),
    ...(quote.nextOffer ? { nextOffer: quote.nextOffer } : {}),
    firstPurchaseOptions: quote.firstPurchaseOptions,
    selectedFirstPurchase:
      (hold.firstPurchase as FirstCreditPurchaseOption | null) ?? null,
    payAfterEstimate: quote.payAfterEstimate,
    payAfterTerms: quote.payAfterTerms ?? null,
    lessonCreditTerms: quote.lessonCreditTerms ?? null,
    enrollmentId,
    classroom: enrollmentId
      ? (classroom ?? { status: 'setting_up', classroomId: null })
      : null,
  };
}

@Injectable()
export class BookingHoldsService {
  private readonly logger = new Logger(BookingHoldsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly classrooms: ClassroomProvisioningService,
    @Optional() private readonly funnel?: BookingFunnel,
  ) {}

  async create(
    authUserId: string,
    orgId: string,
    input: CreateHoldInput,
  ): Promise<BookingHoldVM> {
    try {
      const hold = await this.createHold(authUserId, orgId, input);
      this.funnel?.forUser(authUserId, BOOKING_FUNNEL_EVENTS.holdCreated, {
        orgId,
        holdId: hold.holdId,
        paymentOption: hold.paymentOption,
        firstPurchase: hold.selectedFirstPurchase,
        lessonCount: hold.lessons.length,
      });
      return this.withCardOffer(orgId, hold);
    } catch (error) {
      const code = rejectionCodeOf(error);
      if (code)
        this.funnel?.forUser(authUserId, BOOKING_FUNNEL_EVENTS.holdRejected, {
          orgId,
          code,
        });
      throw error;
    }
  }

  /** ADR-032 §7: the family chose a child for a tutor's class offer. */
  async createFromClassOffer(
    authUserId: string,
    orgId: string,
    input: CreateHoldInput,
    offer: ClassOfferHold,
  ): Promise<BookingHoldVM> {
    const hold = await this.createHold(authUserId, orgId, input, undefined, offer);
    this.funnel?.forUser(authUserId, BOOKING_FUNNEL_EVENTS.holdCreated, {
      orgId,
      holdId: hold.holdId,
      paymentOption: hold.paymentOption,
      firstPurchase: hold.selectedFirstPurchase,
      lessonCount: hold.lessons.length,
    });
    return this.withCardOffer(orgId, hold);
  }

  private async createHold(
    authUserId: string,
    orgId: string,
    input: CreateHoldInput,
    staffAccountId?: string,
    fromOffer?: ClassOfferHold,
  ): Promise<BookingHoldVM> {
    // TASK-033: staff book on a family's behalf; the hold is theirs and lasts
    // the staff hold time so the family can pay from the request link.
    const learner = staffAccountId
      ? {
          ...(await readStaffBookingLearnerContext(this.prisma, {
            orgId,
            learnerProfileId: input.learnerProfileId,
          })),
          guardianAccountId: staffAccountId,
        }
      : await readBookingLearnerContext(this.prisma, {
          authUserId,
          orgId,
          learnerProfileId: input.learnerProfileId,
        });
    if (learner.status === 'grade_required') {
      throw new BadRequestException({
        code: 'grade_required',
        message: 'Add the learner’s grade first.',
      });
    }

    // DEP-006: the booking guardian picks among families where they hold billing permission.
    const billingFamilyId =
      input.billingFamilyId ??
      (learner.billingFamilyIds.length === 1 ? learner.billingFamilyIds[0] : undefined);
    if (!billingFamilyId) {
      throw new BadRequestException({
        code: 'billing_family_required',
        message: 'Choose which family pays.',
      });
    }
    if (!learner.billingFamilyIds.includes(billingFamilyId)) {
      throw new BadRequestException({
        code: 'billing_family_invalid',
        message: 'You cannot book for that family.',
      });
    }

    const replay = await this.prisma.bookingHold.findUnique({
      where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
    });
    if (replay) return this.replayed(replay, learner.guardianAccountId);
    // Attribution only: a code for another tutor records nothing.
    const viaCode = input.tutorCode
      ? await resolveTutorCode(this.prisma, {
          orgId,
          accountId: learner.guardianAccountId,
          rawCode: input.tutorCode,
        })
      : null;
    const tutorCodeId =
      viaCode && viaCode.tutorProfileId === input.tutorProfileId ? viaCode.codeId : null;

    const now = new Date();
    const config = await readBookingConfiguration(this.prisma, {
      orgId,
      subjectId: input.subjectId,
      onDate: utcDay(now),
    });
    if (!config) throw new NotFoundException('This subject is not open for booking.');
    const { settings, offering } = config;
    const tutorTerms = await readTutorBookingTerms(this.prisma, {
      orgId,
      tutorProfileId: input.tutorProfileId,
      subjectId: input.subjectId,
      onDate: now,
      offering,
    });
    const cancellationTerms = await readApprovedCancellationTerms(this.prisma, {
      orgId,
      tutorProfileId: input.tutorProfileId,
    });
    // The slot was quoted under this tutor's effective commercial terms.
    const paymentOption = tutorTerms.paymentOption;
    const firstPurchase =
      paymentOption !== 'lesson_credit'
        ? null
        : (input.firstPurchase ??
          (tutorTerms.introductoryOffer !== 'none' &&
          offering.defaultFirstPurchase === 'first_lesson'
            ? ((offering.allowedFirstPurchases.find(
                (option) => option !== 'first_lesson',
              ) ?? offering.defaultFirstPurchase) as FirstCreditPurchaseOption)
            : (offering.defaultFirstPurchase as FirstCreditPurchaseOption)));
    if (firstPurchase && !offering.allowedFirstPurchases.includes(firstPurchase)) {
      throw new BadRequestException({
        code: 'first_purchase_not_allowed',
        message: 'That starting credit option is not offered.',
      });
    }

    const firstLessonMs = Date.parse(input.firstLessonAt);
    if (!Number.isFinite(firstLessonMs) || firstLessonMs <= now.getTime()) {
      throw new ConflictException({
        code: 'slot_unavailable',
        message: 'That time is no longer available.',
      });
    }
    const firstLessonAt = new Date(firstLessonMs).toISOString();
    const recurrenceDate = getLocalDate(firstLessonAt, input.recurrenceTimezone);
    const recurrenceLocalTime = getLocalTime(firstLessonAt, input.recurrenceTimezone);
    const recurrenceWeekday = recurrenceDate
      ? (['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][
          new Date(`${recurrenceDate}T00:00:00Z`).getUTCDay()
        ] as WeekdayVM)
      : null;
    if (
      !isValidTimezone(input.recurrenceTimezone) ||
      recurrenceWeekday !== input.recurrenceWeekday ||
      recurrenceLocalTime !== input.recurrenceLocalTime
    ) {
      throw new BadRequestException({
        code: 'recurrence_mismatch',
        message: 'The selected weekly time does not match the first lesson.',
      });
    }

    // The tutor must still be eligible and available at this weekly time.
    const { tutors } = await readTutorAvailability(this.prisma, {
      orgId,
      subjectId: input.subjectId,
      gradeId: learner.gradeId,
      tutorProfileId: input.tutorProfileId,
    });
    const tutor = tutors[0];
    const horizonEnd = bookingHorizonEnd(
      firstLessonAt,
      offering.bookingHorizonWeeks,
      settings.billingTimezone,
    );
    const offered =
      tutor &&
      findWeeklySlotCandidates({
        orgId,
        tutorProfileId: tutor.tutorProfileId,
        tutorTimezone: tutor.timezone,
        recurrenceTimezone: input.recurrenceTimezone,
        availability: tutor.availability,
        searchStart: new Date(firstLessonMs),
        searchEnd: new Date(firstLessonMs + 1),
        durationMinutes: offering.durationMinutes,
        horizonEnd,
        occupiedSchedules: [],
        holdsAndBlocks: [],
        closures: [],
      })[0];
    if (
      !tutor ||
      !offered ||
      offered.recurrenceWeekday !== input.recurrenceWeekday ||
      offered.recurrenceLocalTime !== input.recurrenceLocalTime ||
      // TASK-040: the tutor's notice, in calendar days in their timezone.
      !meetsNewClassNotice(
        firstLessonAt,
        now,
        newClassNoticeDaysOf(config),
        tutor.timezone,
      )
    ) {
      throw new ConflictException({
        code: 'slot_unavailable',
        message: 'That time is no longer available.',
      });
    }

    // ADR-035 phase 3: asked before the transaction, since it may ask PostHog.
    const currenciesOn = await familyCurrenciesFlagOn(orgId);
    try {
      const hold = await this.prisma.$transaction(
        async (tx) => {
          // Serialize with other hold and schedule writers for this tutor and learner;
          // the exclusion constraint is the backstop.
          await takeBookingLocks(
            tx,
            bookingLockKeys(orgId, {
              tutorProfileIds: [tutor.tutorProfileId],
              learnerProfileIds: [input.learnerProfileId],
            }),
          );
          await tx.$queryRaw`select public.expire_booking_holds(${orgId}::uuid)`;
          if (fromOffer) await this.releaseClassOffer(tx, orgId, fromOffer, now);

          const occupancy = await readBookingOccupancy(
            tx,
            createSupabaseServiceClient(),
            {
              orgId,
              tutorProfileIds: [tutor.tutorProfileId],
              learnerProfileId: input.learnerProfileId,
              // From a week before: the weekly commitment counts the whole first week.
              from: new Date(firstLessonMs - 8 * DAY_MS),
              to: new Date(horizonEnd.getTime() + offering.durationMinutes * 60_000),
            },
          );
          const candidate = buildWeeklyCandidate({
            orgId,
            tutorProfileId: tutor.tutorProfileId,
            tutorTimezone: tutor.timezone,
            recurrenceTimezone: input.recurrenceTimezone,
            weekday: input.recurrenceWeekday,
            startAt: firstLessonAt,
            durationMinutes: offering.durationMinutes,
          });
          const coverage = checkWeeklySlotCoverage({
            candidate,
            horizonEnd,
            closures: occupancy.closures,
            ...occupancy.forTutor(tutor.tutorProfileId),
          });
          if (
            !coverage ||
            coverage.lessons[0]!.startAt !== firstLessonAt ||
            !lessonsFitTutorAvailability(
              coverage.lessons,
              tutor.timezone,
              tutor.availability,
              offering.durationMinutes,
            ) ||
            !fitsWeeklyCommitment({
              lessons: coverage.lessons,
              tutorTimezone: tutor.timezone,
              weeklyCommitmentHours: tutor.weeklyCommitmentHours,
              teaching: occupancy.teachingFor(
                tutor.tutorProfileId,
                new Date(firstLessonMs - 8 * DAY_MS),
                new Date(horizonEnd.getTime() + offering.durationMinutes * 60_000),
                tutor.timezone,
              ),
            })
          ) {
            throw new ConflictException({
              code: 'slot_unavailable',
              message: 'That time is no longer available.',
            });
          }

          const lessonDates = billingDatesOf(coverage.lessons, settings.billingTimezone);
          // ADR-023: the class being booked counts toward offers from its first lesson.
          const offerRequest = {
            orgId,
            learnerProfileId: input.learnerProfileId,
            billingFamilyId,
            lesson: { subjectId: input.subjectId, tutorProfileId: tutor.tutorProfileId },
            settingsAsOf: now,
            newClassFrom: [...lessonDates].sort()[0] ?? now.toISOString().slice(0, 10),
          };
          const offerContext = await readOfferContext(tx, offerRequest);
          const offers = offersByDate(offerContext, offerRequest, lessonDates);
          // ADR-035 phase 3: the hold is priced in the family's billing currency.
          const currency = await familyBillingCurrency(tx, {
            orgId,
            familyId: billingFamilyId,
            academyCurrency: settings.currency,
            flagOn: currenciesOn,
          });
          const familyPricing = await familyPricingFor(tx, {
            orgId,
            currency,
            academyCurrency: settings.currency,
            lessonDates,
            now,
          });
          const quotes = await readEffectiveLessonQuotes(
            tx.tutoringPricingSetting,
            {
              orgId,
              ...familyPricing,
              subjectId: input.subjectId,
              qualifiedTutorProfileId: tutor.tutorProfileId,
              quotedAt: now,
              baseMinutes: offering.baseMinutes,
              lessonMinutes: offering.durationMinutes,
              offerRules: offerRulesOf(offers),
              pay: await readTutorPay(tx, {
                orgId,
                tutorProfileId: tutor.tutorProfileId,
                billingCurrency: currency,
                academyCurrency: settings.currency,
                lessonDates,
                now,
              }),
            },
            lessonDates,
          );
          const priced = priceLessons(coverage.lessons, settings.billingTimezone, quotes);
          if (!priced)
            throw new NotFoundException('This subject is not open for booking.');
          let { lessons, pricing } = priced;
          const offerType = tutorTerms.introductoryOffer;
          const introductory =
            offerType !== 'none' &&
            (await mayUseIntroductoryOffer(tx, {
              orgId,
              learnerProfileId: input.learnerProfileId,
              subjectId: input.subjectId,
            }))
              ? applyIntroductoryOffer(offerType, lessons, pricing)
              : null;
          if (introductory) {
            lessons = introductory.lessons;
            pricing = introductory.pricing;
          }
          const currentSlotVersion = slotQuoteVersion({
            tutorProfileId: tutor.tutorProfileId,
            recurrenceWeekday: input.recurrenceWeekday,
            recurrenceLocalTime: input.recurrenceLocalTime,
            recurrenceTimezone: input.recurrenceTimezone,
            currency: currency,
            paymentOption,
            introductoryOffer: introductory?.offer.type ?? 'none',
            durationMinutes: offering.durationMinutes,
            lessons,
            pricing,
          });
          // An offer has no quote yet: the family reviews this one before paying.
          if (!fromOffer && currentSlotVersion !== input.quoteVersion) {
            throw new ConflictException({
              code: 'stale_quote',
              message: 'The dates or price changed. Review the updated booking.',
              quoteVersion: currentSlotVersion,
              lessons,
            });
          }

          const quote = await this.buildHoldQuote(tx, {
            orgId,
            billingFamilyId,
            config,
            cancellationTerms,
            paymentOption,
            lessons,
            pricing,
            introductoryOffer: introductory?.offer ?? null,
            offers: appliedOffersOf(offers),
            nextOffer: nextOfferForBooking(offerContext, offerRequest),
            skippedForClosure: coverage.skippedForClosure,
            slotQuoteVersion: currentSlotVersion,
            currency,
          });
          if (
            firstPurchase &&
            !quote.firstPurchaseOptions.some((option) => option.option === firstPurchase)
          ) {
            throw new ConflictException({
              code: 'first_purchase_unavailable',
              message:
                'There are not enough eligible lessons for that starting credit option.',
              firstPurchaseOptions: quote.firstPurchaseOptions,
            });
          }
          const created = await tx.bookingHold.create({
            data: {
              orgId,
              operationKey: input.operationKey,
              billingFamilyId,
              learnerProfileId: input.learnerProfileId,
              tutorProfileId: tutor.tutorProfileId,
              subjectId: input.subjectId,
              offeringId: offering.id,
              paymentOption,
              firstPurchase,
              weekday: offered.weekday satisfies WeekdayVM,
              tutorLocalTime: getLocalTime(firstLessonAt, tutor.timezone)!,
              tutorTimezone: tutor.timezone,
              recurrenceWeekday: input.recurrenceWeekday,
              recurrenceLocalTime: input.recurrenceLocalTime,
              recurrenceTimezone: input.recurrenceTimezone,
              currency: currency,
              quoteVersion: quoteVersionOf(quote),
              tutorCodeId,
              classOfferId: fromOffer?.offerId ?? null,
              quote: quote as unknown as Prisma.InputJsonValue,
              expiresAt: new Date(
                Math.max(
                  now.getTime() +
                    (staffAccountId
                      ? settings.staffHoldHours * 60 * 60_000
                      : settings.selfHoldMinutes * 60_000),
                  fromOffer?.expiresAt.getTime() ?? 0,
                ),
              ),
              createdByKind: staffAccountId ? 'staff' : 'guardian',
              createdByAccountId: learner.guardianAccountId,
              createdAt: now,
            },
          });
          await tx.$executeRaw`
            insert into public.booking_occurrence_claims (org_id, hold_id, tutor_profile_id, learner_profile_id, slot)
            select ${orgId}::uuid, ${created.id}::uuid, ${tutor.tutorProfileId}::uuid, ${input.learnerProfileId}::uuid,
                   tstzrange(lesson.start_at, lesson.end_at, '[)')
              from unnest(${lessons.map((lesson) => lesson.startAt)}::timestamptz[],
                          ${lessons.map((lesson) => lesson.endAt)}::timestamptz[]) as lesson(start_at, end_at)
          `;
          if (fromOffer)
            await tx.tutoringClassOffer.update({
              where: { id: fromOffer.offerId },
              data: {
                status: 'chosen',
                learnerProfileId: input.learnerProfileId,
                holdId: created.id,
                decidedByAccountId: learner.guardianAccountId,
                decidedAt: now,
              },
            });
          if (fromOffer)
            await recordBillingAudit(tx, {
              orgId,
              actorKind: 'guardian',
              actorId: learner.guardianAccountId,
              action: 'class_offer_chosen',
              targetId: fromOffer.familyId,
              reason: 'The family chose a child for the tutor’s class offer',
              requestSource: 'class-offers',
              beforeValues: { status: 'awaiting_family' },
              afterValues: {
                offerId: fromOffer.offerId,
                status: 'chosen',
                holdId: created.id,
                learnerProfileId: input.learnerProfileId,
              },
            });
          return created;
        },
        { timeout: 15_000 },
      );
      return toHoldVM(hold);
    } catch (error) {
      if (isExclusionViolation(error)) {
        throw new ConflictException({
          code: 'slot_taken',
          message: 'Another family just booked that time.',
        });
      }
      if (isUniqueViolation(error)) {
        const existing = await this.prisma.bookingHold.findUnique({
          where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
        });
        if (existing) return this.replayed(existing, learner.guardianAccountId);
      }
      throw error;
    }
  }

  /** Locks a waiting offer and frees its time for the hold being made from it. */
  private async releaseClassOffer(
    tx: Prisma.TransactionClient,
    orgId: string,
    offer: ClassOfferHold,
    now: Date,
  ) {
    const [row] = await tx.$queryRaw<
      Array<{ status: string; familyId: string; expiresAt: Date }>
    >`
      select status, family_id as "familyId", expires_at as "expiresAt"
        from public.tutoring_class_offers
       where org_id = ${orgId}::uuid and id = ${offer.offerId}::uuid
       for update
    `;
    if (
      !row ||
      row.familyId !== offer.familyId ||
      row.status !== 'awaiting_family' ||
      row.expiresAt.getTime() <= now.getTime()
    )
      throw new ConflictException({
        code: 'class_offer_closed',
        message: 'This offer is no longer open. Ask the tutor for another time.',
      });
    await tx.$executeRaw`
      update public.booking_occurrence_claims set active = false
       where org_id = ${orgId}::uuid and class_offer_id = ${offer.offerId}::uuid and active
    `;
  }

  /**
   * TASK-033 (REQ-023): staff hold a time for a family. The hold lasts the
   * staff hold time, names the family that pays, and is finished by the family
   * from a payment-request link, or by staff recording pay-after consent.
   */
  async createForFamily(
    authUserId: string,
    orgId: string,
    input: CreateHoldInput & { billingFamilyId: string },
  ): Promise<BookingHoldVM> {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    return this.createHold(authUserId, orgId, input, staffAccountId);
  }

  /**
   * TASK-033: sends (or resends) the family a link to finish a staff-made
   * booking: pay for lesson credit, or accept pay-after terms. Each send is
   * audited and notifies every guardian who manages the family's billing.
   */
  async sendPaymentRequest(authUserId: string, orgId: string, holdId: string) {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    return this.prisma.$transaction(async (tx) => {
      const [hold] = await tx.$queryRaw<Array<{ id: string }>>`
        select id from public.booking_holds
         where org_id = ${orgId}::uuid and id = ${holdId}::uuid for update
      `;
      if (!hold) throw new NotFoundException('Booking not found');
      const row = await tx.bookingHold.findUniqueOrThrow({ where: { id: holdId } });
      if (row.status !== 'held' || row.expiresAt <= new Date())
        throw new ConflictException({
          code: 'hold_expired',
          message: 'This time is no longer held. Hold it again before sending.',
        });
      const vm = toHoldVM(row);
      const chargeToday =
        vm.paymentOption === 'lesson_credit'
          ? (vm.firstPurchaseOptions.find(
              (option) => option.option === vm.selectedFirstPurchase,
            )?.chargeTodayMinor ?? null)
          : null;
      const audit = await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffAccountId,
        action: 'booking_payment_requested',
        targetId: holdId,
        reason: 'Staff sent the family a link to finish the booking',
        requestSource: 'booking-api',
        beforeValues: {},
        afterValues: {
          paymentOption: vm.paymentOption,
          chargeTodayMinor: chargeToday,
          expiresAt: vm.expiresAt,
        },
      });
      const sent = await enqueueBillingNotice(tx, {
        orgId,
        familyId: row.billingFamilyId,
        verb: 'billing.booking.payment_request',
        dedupeKey: `billing_notice:hold:${holdId}:request:${audit.id}`,
        amountMinor: chargeToday,
        currency: row.currency,
        dueDate: vm.expiresAt.slice(0, 10),
        holdId,
        toOption: vm.paymentOption,
      });
      if (!sent)
        throw new BadRequestException({
          code: 'no_billing_guardian',
          message: 'No guardian manages billing for this family.',
        });
      return { holdId, sentAt: audit.createdAt.toISOString(), expiresAt: vm.expiresAt };
    });
  }

  /** TASK-033 (REQ-023): staff confirm pay-after with the guardian's recorded consent. */
  async confirmPayAfterForFamily(
    authUserId: string,
    orgId: string,
    holdId: string,
    input: { termsVersion: string; payingGuardianAccountId: string; consentNote: string },
  ): Promise<BookingHoldVM> {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    try {
      return await this.confirmPayAfter(
        authUserId,
        orgId,
        holdId,
        { termsVersion: input.termsVersion },
        {
          staffAccountId,
          payingGuardianAccountId: input.payingGuardianAccountId,
          consentNote: input.consentNote.trim(),
        },
      );
    } catch (caught) {
      if (caught instanceof IntroductoryOfferUsedError) throw introductoryOfferUsed();
      throw caught;
    }
  }

  /**
   * A lesson-credit booking whose first purchase the family's credit already
   * covers (`chargeTodayMinor` 0): confirms it without a payment and reserves
   * credit on hand for the covered lessons, then creates the classroom. The
   * credit is checked again here, because it may have been spent since the
   * quote; then the family pays by checkout instead.
   */
  async confirmWithCredit(authUserId: string, orgId: string, holdId: string) {
    return this.confirmFromCredit(authUserId, orgId, holdId);
  }

  /** TASK-033: staff confirm with the family's credit on hand, on their behalf. */
  async confirmWithCreditForFamily(
    authUserId: string,
    orgId: string,
    holdId: string,
    input: { payingGuardianAccountId: string },
  ) {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    return this.confirmFromCredit(authUserId, orgId, holdId, {
      staffAccountId,
      payingGuardianAccountId: input.payingGuardianAccountId,
    });
  }

  private async confirmFromCredit(
    authUserId: string,
    orgId: string,
    holdId: string,
    staff?: { staffAccountId: string; payingGuardianAccountId: string },
  ): Promise<BookingHoldVM> {
    let confirmed:
      | { hold: HoldRow; enrollmentId: string }
      | { blocked: 'notice_too_short' };
    try {
      confirmed = await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
          select id from public.booking_holds where org_id = ${orgId}::uuid and id = ${holdId}::uuid for update
        `;
        if (!locked) throw new NotFoundException('Booking not found');
        const hold = await tx.bookingHold.findUniqueOrThrow({ where: { id: holdId } });
        await takeBookingLocks(
          tx,
          bookingLockKeys(orgId, {
            tutorProfileIds: [hold.tutorProfileId],
            learnerProfileIds: [hold.learnerProfileId],
          }),
        );
        const guardianAccountId = staff
          ? await requireBillingGuardian(
              tx,
              orgId,
              hold.billingFamilyId,
              staff.payingGuardianAccountId,
            )
          : await requireGuardianForFamily(tx, {
              authUserId,
              orgId,
              familyId: hold.billingFamilyId,
            });
        const existing = await tx.tutoringEnrollment.findUnique({
          where: { orgId_holdId: { orgId, holdId } },
          select: { id: true },
        });
        if (existing) return { hold, enrollmentId: existing.id };
        if (hold.status !== 'held' || hold.expiresAt <= now)
          throw new ConflictException({
            code: 'hold_expired',
            message: 'This time is no longer held. Choose a time again.',
          });
        const vm = toHoldVM(hold);
        const option = vm.firstPurchaseOptions.find(
          (quote) => quote.option === vm.selectedFirstPurchase,
        );
        if (
          hold.paymentOption !== 'lesson_credit' ||
          !option?.coveredLessonStarts?.length ||
          option.chargeTodayMinor !== 0
        )
          throw new ConflictException({
            code: 'payment_required',
            message: 'This booking needs a payment. Pay to confirm it.',
          });
        const covered = vm.lessons.filter((lesson) =>
          option.coveredLessonStarts!.includes(lesson.startAt),
        );
        const needed = covered.reduce((total, lesson) => total + lesson.priceMinor, 0);
        const account = await ensureBillingAccount(tx, {
          orgId,
          familyId: hold.billingFamilyId,
          currency: hold.currency,
        });
        const balances = await readBalances(tx, account.id);
        if (balances.paid_available + balances.promo_available < needed)
          throw new ConflictException({
            code: 'credit_changed',
            message:
              'Your credit no longer covers these lessons. Choose the time again to pay.',
          });
        const quote = hold.quote as unknown as HoldQuote;
        if (
          !meetsNewClassNotice(
            quote.lessons[0]!.startAt,
            now,
            quote.policy.newClassNoticeDays ?? DEFAULT_NEW_CLASS_NOTICE_DAYS,
            hold.tutorTimezone ?? 'UTC',
          )
        ) {
          await tx.bookingHold.update({
            where: { id: holdId },
            data: { status: 'expired', resolvedAt: now },
          });
          return { blocked: 'notice_too_short' as const };
        }
        const enrollment = await tx.tutoringEnrollment.create({
          data: {
            orgId,
            holdId,
            billingCurrency: hold.currency,
            billingFamilyId: hold.billingFamilyId,
            learnerProfileId: hold.learnerProfileId,
            tutorProfileId: hold.tutorProfileId,
            tutorCodeId: hold.tutorCodeId,
            subjectId: hold.subjectId,
            offeringId: hold.offeringId,
            paymentOption: 'lesson_credit',
            firstPurchase: hold.firstPurchase,
            billingStartDate: new Date(`${quote.lessons[0]!.billingDate}T00:00:00.000Z`),
            policySnapshot: quote.policy as unknown as Prisma.InputJsonValue,
            quote: hold.quote as Prisma.InputJsonValue,
            payingGuardianAccountId: guardianAccountId,
            confirmedByKind: staff ? 'staff' : 'guardian',
            confirmedByAccountId: staff?.staffAccountId ?? guardianAccountId,
            confirmationMethod: 'credit_on_hand',
          },
          select: { id: true },
        });
        await redeemIntroductoryOffer(tx, {
          orgId,
          learnerProfileId: hold.learnerProfileId,
          subjectId: hold.subjectId,
          tutorProfileId: hold.tutorProfileId,
          enrollmentId: enrollment.id,
          offer: quote.introductoryOffer ?? null,
        });
        const actor = staff
          ? { kind: 'staff' as const, id: staff.staffAccountId }
          : { kind: 'guardian' as const, id: guardianAccountId };
        for (const lesson of covered) {
          if (lesson.priceMinor === 0) continue;
          await postLedgerOperation(tx, {
            orgId,
            billingAccountId: account.id,
            operationKey: `booking-credit:${holdId}:reserve:${lesson.startAt}`,
            operation: { type: 'reservation', amountMinor: lesson.priceMinor },
            lesson: {
              enrollmentId: enrollment.id,
              occurrenceKey: new Date(lesson.startAt),
              learnerProfileId: hold.learnerProfileId,
            },
            actor,
            requestSource: 'booking-api',
          });
        }
        await recordBillingAudit(tx, {
          orgId,
          actorKind: actor.kind,
          actorId: actor.id,
          action: 'booking_confirmed_with_credit',
          targetId: enrollment.id,
          reason: staff
            ? 'Staff confirmed the booking with the family’s credit on hand'
            : 'Family confirmed the booking with credit on hand',
          requestSource: 'booking-api',
          beforeValues: { holdStatus: hold.status },
          afterValues: {
            holdId,
            reservedMinor: needed,
            lessonCount: covered.length,
            currency: hold.currency,
          },
        });
        const confirmedHold = await tx.bookingHold.update({
          where: { id: holdId },
          data: { status: 'confirmed', resolvedAt: now },
        });
        return { hold: confirmedHold, enrollmentId: enrollment.id };
      });
    } catch (caught) {
      if (caught instanceof IntroductoryOfferUsedError) throw introductoryOfferUsed();
      throw caught;
    }
    if ('blocked' in confirmed)
      throw new ConflictException({
        code: 'notice_too_short',
        message: 'That first lesson is now too soon for the tutor. Choose a time again.',
      });
    const classroom = await this.classrooms.provisionNow(
      orgId,
      confirmed.enrollmentId,
      staff ? 'staff-confirmation' : 'family-confirmation',
    );
    return toHoldVM(confirmed.hold, confirmed.enrollmentId, classroom);
  }

  /** TASK-033: staff let go of a hold they made, freeing its time. */
  async releaseForFamily(authUserId: string, orgId: string, holdId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const released = await this.prisma.bookingHold.updateMany({
      where: { orgId, id: holdId, status: 'held' },
      data: { status: 'released', resolvedAt: new Date() },
    });
    const hold = await this.prisma.bookingHold.findFirst({
      where: { orgId, id: holdId },
    });
    if (!hold) throw new NotFoundException('Booking not found');
    return released.count ? toHoldVM(hold) : this.withClassroom(hold);
  }

  async get(authUserId: string, orgId: string, holdId: string): Promise<BookingHoldVM> {
    const hold = await this.findAuthorized(authUserId, orgId, holdId);
    return this.withCardOffer(orgId, await this.withClassroom(hold));
  }

  /** A held time also says whether to ask for a card; failing to read it never blocks booking. */
  private async withCardOffer(orgId: string, vm: BookingHoldVM): Promise<BookingHoldVM> {
    if (vm.status !== 'held') return vm;
    const cardOffer = await readBookingCardOffer(this.prisma, orgId, vm.holdId).catch(
      (error: unknown) => {
        this.logger.warn(`Reading the card offer failed: ${String(error)}`);
        return null;
      },
    );
    // ADR-035: a lesson-credit booking paid by card shows the card fee at review.
    const cardFee =
      vm.paymentOption === 'lesson_credit'
        ? await readCardFeePolicy(this.prisma, orgId, vm.currency).catch(
            (error: unknown) => {
              this.logger.warn(`Reading the card fee failed: ${String(error)}`);
              return null;
            },
          )
        : null;
    return { ...vm, cardOffer, ...(cardFee ? { cardFee } : {}) };
  }

  async release(
    authUserId: string,
    orgId: string,
    holdId: string,
  ): Promise<BookingHoldVM> {
    const hold = await this.findAuthorized(authUserId, orgId, holdId);
    if (hold.status !== 'held') return this.withClassroom(hold);
    const released = await this.prisma.bookingHold.updateMany({
      where: { orgId, id: holdId, status: 'held' },
      data: { status: 'released', resolvedAt: new Date() },
    });
    const current = await this.prisma.bookingHold.findUniqueOrThrow({
      where: { id: holdId },
    });
    return released.count ? toHoldVM(current) : this.withClassroom(current);
  }

  /**
   * TASK-023: staff approve a pay-after booking that a family with a past-due
   * balance asked for. Approval is audited and lets the family book pay-after
   * for the next few days; if the time is still held, the booking is confirmed
   * now on the terms the guardian accepted, otherwise the family books again.
   */
  async approvePastDueBooking(
    authUserId: string,
    orgId: string,
    holdId: string,
    input: { note: string },
  ): Promise<{ holdId: string; confirmed: boolean; hold: BookingHoldVM | null }> {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    const note = input.note.trim();
    if (note.length < 3) throw new BadRequestException('Give a reason for the approval.');
    const [request] = await this.prisma.$queryRaw<
      Array<{ familyId: string; guardianAccountId: string; termsVersion: string }>
    >`
      select after_values ->> 'familyId' as "familyId",
             after_values ->> 'guardianAccountId' as "guardianAccountId",
             after_values ->> 'termsVersion' as "termsVersion"
        from public.audit_events
       where org_id = ${orgId}::uuid and target_id = ${holdId}
         and action = 'billing.pay_after_approval_requested'
       order by occurred_at desc limit 1
    `;
    if (!request) throw new NotFoundException('No approval request for this booking');
    const hold = await this.prisma.bookingHold.findUnique({
      where: { orgId_id: { orgId, id: holdId } },
      select: { status: true, expiresAt: true, currency: true },
    });
    const canConfirm = hold?.status === 'held' && hold.expiresAt > new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`select id from public.booking_holds
        where org_id = ${orgId}::uuid and id = ${holdId}::uuid for update`;
      if (await this.pastDueDecision(tx, orgId, holdId, 'pay_after_past_due_declined'))
        throw new ConflictException({
          code: 'approval_declined',
          message: 'This booking request was already declined.',
        });
      const previous = await tx.auditEvent.findFirst({
        where: {
          orgId,
          targetId: request.familyId,
          action: billingAction('pay_after_past_due_approved'),
          afterValues: { path: ['holdId'], equals: holdId },
        },
      });
      if (previous) return;
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffAccountId,
        action: 'pay_after_past_due_approved',
        targetId: request.familyId,
        reason: note,
        requestSource: 'booking-api',
        beforeValues: {},
        afterValues: { holdId, guardianAccountId: request.guardianAccountId },
      });
      if (hold && !canConfirm && hold.status !== 'confirmed')
        await enqueueBillingNotice(tx, {
          orgId,
          familyId: request.familyId,
          verb: 'billing.booking.past_due_approved',
          dedupeKey: `billing_notice:hold:${holdId}:past_due_approved`,
          amountMinor: null,
          currency: hold.currency,
          holdId,
        });
    });
    if (!canConfirm) return { holdId, confirmed: false, hold: null };
    const confirmed = await this.confirmPayAfter(
      authUserId,
      orgId,
      holdId,
      { termsVersion: request.termsVersion },
      {
        staffAccountId,
        payingGuardianAccountId: request.guardianAccountId,
        consentNote: note,
        pastDueApproval: true,
      },
    );
    return { holdId, confirmed: true, hold: confirmed };
  }

  /**
   * TASK-023: staff decline a pay-after booking requested by a family with a
   * past-due balance. The decision is audited, the hold is released so its time
   * is free again, and the family is told to settle what is past due (or choose
   * lesson credit) before booking pay-after. Declining twice is a no-op; a
   * request that was already approved cannot be declined.
   */
  async declinePastDueBooking(
    authUserId: string,
    orgId: string,
    holdId: string,
    input: { note: string },
  ): Promise<{ holdId: string; declined: true }> {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    const note = input.note.trim();
    if (note.length < 3) throw new BadRequestException('Give a reason for declining.');
    const [request] = await this.prisma.$queryRaw<
      Array<{ familyId: string; guardianAccountId: string }>
    >`
      select after_values ->> 'familyId' as "familyId",
             after_values ->> 'guardianAccountId' as "guardianAccountId"
        from public.audit_events
       where org_id = ${orgId}::uuid and target_id = ${holdId}
         and action = 'billing.pay_after_approval_requested'
       order by occurred_at desc limit 1
    `;
    if (!request) throw new NotFoundException('No approval request for this booking');
    await this.prisma.$transaction(async (tx) => {
      const [hold] = await tx.$queryRaw<Array<{ status: string; currency: string }>>`
        select status, currency from public.booking_holds
         where org_id = ${orgId}::uuid and id = ${holdId}::uuid for update`;
      if (!hold) throw new NotFoundException('Booking hold not found');
      if (await this.pastDueDecision(tx, orgId, holdId, 'pay_after_past_due_declined'))
        return;
      if (
        hold.status === 'confirmed' ||
        (await this.pastDueDecision(tx, orgId, holdId, 'pay_after_past_due_approved'))
      )
        throw new ConflictException({
          code: 'already_approved',
          message: 'This booking request was already approved.',
        });
      if (hold.status === 'held')
        await tx.bookingHold.update({
          where: { orgId_id: { orgId, id: holdId } },
          data: { status: 'released', resolvedAt: new Date() },
        });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffAccountId,
        action: 'pay_after_past_due_declined',
        targetId: request.familyId,
        reason: note,
        requestSource: 'booking-api',
        beforeValues: { holdStatus: hold.status },
        afterValues: {
          holdId,
          guardianAccountId: request.guardianAccountId,
          holdStatus: hold.status === 'held' ? 'released' : hold.status,
        },
      });
      await enqueueBillingNotice(tx, {
        orgId,
        familyId: request.familyId,
        verb: 'billing.booking.past_due_declined',
        dedupeKey: `billing_notice:hold:${holdId}:past_due_declined`,
        amountMinor: null,
        currency: hold.currency,
      });
    });
    return { holdId, declined: true };
  }

  /** The staff decision recorded for a past-due approval request, if any. */
  private async pastDueDecision(
    tx: Prisma.TransactionClient,
    orgId: string,
    holdId: string,
    action: 'pay_after_past_due_approved' | 'pay_after_past_due_declined',
  ) {
    const [row] = await tx.$queryRaw<Array<{ id: string }>>`
      select id from public.audit_events
       where org_id = ${orgId}::uuid and action = ${billingAction(action)}
         and after_values ->> 'holdId' = ${holdId}
       limit 1
    `;
    return Boolean(row);
  }

  /**
   * TASK-007: confirms a pay-after-lessons booking with nothing charged, then
   * creates its classroom. The family must accept the exact terms shown with the
   * hold. Accepting twice returns the same enrollment because a hold confirms at
   * most once; a classroom that could not be created yet is retried by the
   * provisioning worker.
   */
  async acceptPayAfter(
    authUserId: string,
    orgId: string,
    holdId: string,
    input: { termsVersion: string },
  ): Promise<BookingHoldVM> {
    try {
      const hold = await this.confirmPayAfter(authUserId, orgId, holdId, input);
      this.funnel?.forUser(authUserId, BOOKING_FUNNEL_EVENTS.payAfterConfirmed, {
        orgId,
        holdId,
        enrollmentId: hold.enrollmentId,
        classroomStatus: hold.classroom?.status ?? null,
      });
      return hold;
    } catch (caught) {
      const error =
        caught instanceof IntroductoryOfferUsedError ? introductoryOfferUsed() : caught;
      const code = rejectionCodeOf(error);
      if (code)
        this.funnel?.forUser(authUserId, BOOKING_FUNNEL_EVENTS.confirmationRejected, {
          orgId,
          holdId,
          code,
        });
      throw error;
    }
  }

  private async confirmPayAfter(
    authUserId: string,
    orgId: string,
    holdId: string,
    input: { termsVersion: string },
    staff?: StaffConsent,
  ): Promise<BookingHoldVM> {
    const termsVersion = input.termsVersion.trim();
    if (!termsVersion) throw new BadRequestException('Terms version required');

    const confirmed = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        select id from public.booking_holds where org_id = ${orgId}::uuid and id = ${holdId}::uuid for update
      `;
      if (!locked) throw new NotFoundException('Booking not found');
      const hold = await tx.bookingHold.findUniqueOrThrow({ where: { id: holdId } });
      const guardianAccountId = staff
        ? await requireBillingGuardian(
            tx,
            orgId,
            hold.billingFamilyId,
            staff.payingGuardianAccountId,
          )
        : await requireGuardianForFamily(tx, {
            authUserId,
            orgId,
            familyId: hold.billingFamilyId,
          });

      const existing = await tx.tutoringEnrollment.findUnique({
        where: { orgId_holdId: { orgId, holdId } },
        select: { id: true, acceptedTermsVersion: true },
      });
      if (existing) {
        if (existing.acceptedTermsVersion !== termsVersion) {
          throw new ConflictException({
            code: 'already_confirmed',
            message: 'This booking was already confirmed under other terms.',
          });
        }
        return { hold, enrollmentId: existing.id };
      }
      if (hold.paymentOption !== 'pay_after') {
        throw new BadRequestException({
          code: 'payment_required',
          message: 'This booking is confirmed when credit is added.',
        });
      }
      if (hold.status !== 'held' || hold.expiresAt <= new Date()) {
        throw new ConflictException({
          code: 'hold_expired',
          message: 'This time is no longer held. Choose a time again.',
        });
      }

      const quote = hold.quote as unknown as HoldQuote;
      // The accepted terms must be the ones presented with this hold, not any string.
      if (!quote.payAfterTerms) {
        throw new ConflictException({
          code: 'hold_expired',
          message: 'This time is no longer held. Choose a time again.',
        });
      }
      if (quote.payAfterTerms.version !== termsVersion) {
        throw new ConflictException({
          code: 'terms_changed',
          message: 'Review the current terms before confirming.',
          payAfterTerms: quote.payAfterTerms,
        });
      }
      // TASK-023: a family with a past-due balance books pay-after only with
      // staff approval. The request is recorded (and committed) here, then the
      // confirmation is refused with a code the apps explain.
      if (!staff && !(await hasPastDueApproval(tx, orgId, hold.billingFamilyId))) {
        const pastDue = await readFamilyPastDue(tx, orgId, hold.billingFamilyId);
        if (pastDue.length) {
          await requestPastDueApproval(tx, {
            orgId,
            holdId,
            familyId: hold.billingFamilyId,
            guardianAccountId,
            termsVersion,
            pastDue,
          });
          return { needsApproval: true as const };
        }
      }
      // TASK-040: a slow confirmation must not shorten the tutor's notice. The hold
      // no longer qualifies, so it is expired here (freeing its time) and the
      // family picks a time again.
      if (
        !meetsNewClassNotice(
          quote.lessons[0]!.startAt,
          now,
          quote.policy.newClassNoticeDays ?? DEFAULT_NEW_CLASS_NOTICE_DAYS,
          hold.tutorTimezone ?? 'UTC',
        )
      ) {
        await tx.bookingHold.update({
          where: { id: holdId },
          data: { status: 'expired', resolvedAt: now },
        });
        return { noticeTooShort: true as const };
      }
      const enrollment = await tx.tutoringEnrollment.create({
        data: {
          orgId,
          holdId,
          billingCurrency: hold.currency,
          billingFamilyId: hold.billingFamilyId,
          learnerProfileId: hold.learnerProfileId,
          tutorProfileId: hold.tutorProfileId,
          tutorCodeId: hold.tutorCodeId,
          subjectId: hold.subjectId,
          offeringId: hold.offeringId,
          paymentOption: hold.paymentOption,
          firstPurchase: hold.firstPurchase,
          billingStartDate: new Date(`${quote.lessons[0]!.billingDate}T00:00:00.000Z`),
          policySnapshot: quote.policy as unknown as Prisma.InputJsonValue,
          quote: hold.quote as Prisma.InputJsonValue,
          payingGuardianAccountId: guardianAccountId,
          acceptedTermsVersion: termsVersion,
          confirmedByKind: staff ? 'staff' : 'guardian',
          confirmedByAccountId: staff?.staffAccountId ?? guardianAccountId,
          confirmationMethod:
            staff && !staff.pastDueApproval ? 'staff_phone_terms' : 'self_service',
        },
        select: { id: true },
      });
      // A pay-after introductory offer is claimed with the enrollment, like prepaid.
      await redeemIntroductoryOffer(tx, {
        orgId,
        learnerProfileId: hold.learnerProfileId,
        subjectId: hold.subjectId,
        tutorProfileId: hold.tutorProfileId,
        enrollmentId: enrollment.id,
        offer: quote.introductoryOffer ?? null,
      });
      // REQ-023: staff record who agreed to the terms, how, and when.
      if (staff)
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'staff',
          actorId: staff.staffAccountId,
          action: 'pay_after_consent_recorded',
          targetId: enrollment.id,
          reason: staff.consentNote,
          requestSource: 'booking-api',
          beforeValues: { holdStatus: hold.status },
          afterValues: {
            holdId,
            payingGuardianAccountId: guardianAccountId,
            acceptedTermsVersion: termsVersion,
            method: staff.pastDueApproval ? 'past_due_approval' : 'staff_phone_terms',
          },
        });
      const confirmedHold = await tx.bookingHold.update({
        where: { id: holdId },
        data: { status: 'confirmed', resolvedAt: new Date() },
      });
      return { hold: confirmedHold, enrollmentId: enrollment.id };
    });
    if ('needsApproval' in confirmed) {
      throw new ConflictException({
        code: PAST_DUE_APPROVAL_CODE,
        message: FAMILY_BILLING_NOTICE_COPY.pastDueBooking,
      });
    }
    if ('noticeTooShort' in confirmed) {
      throw new ConflictException({
        code: 'notice_too_short',
        message: 'That first lesson is now too soon for the tutor. Choose a time again.',
      });
    }
    // One immediate attempt under the provisioning lease; the cron worker retries failures.
    const classroom = await this.classrooms.provisionNow(
      orgId,
      confirmed.enrollmentId,
      'family-confirmation',
    );
    return toHoldVM(confirmed.hold, confirmed.enrollmentId, classroom);
  }

  private async buildHoldQuote(
    tx: Prisma.TransactionClient,
    input: {
      orgId: string;
      billingFamilyId: string;
      config: BookingConfiguration;
      paymentOption: TutoringPaymentOption;
      lessons: BookingHoldVM['lessons'];
      pricing: LessonPricingProvenance[];
      introductoryOffer: BookingHoldVM['introductoryOffer'];
      offers?: BookingHoldVM['offers'];
      nextOffer?: BookingHoldVM['nextOffer'];
      skippedForClosure: HoldQuote['skippedForClosure'];
      slotQuoteVersion: string;
      cancellationTerms: TutorCancellationTermsValues | null;
      /** ADR-035: the family's billing currency; the academy currency without one. */
      currency?: string;
    },
  ): Promise<HoldQuote> {
    const { settings, offering } = input.config;
    const account = await tx.familyBillingAccount.findUnique({
      where: {
        orgId_familyId_currency: {
          orgId: input.orgId,
          familyId: input.billingFamilyId,
          currency: input.currency ?? settings.currency,
        },
      },
      select: { id: true },
    });
    const balances = account ? await readBalances(tx, account.id) : null;
    const availableCreditMinor = balances
      ? balances.paid_available + balances.promo_available
      : 0;
    const lessonCredit = input.paymentOption === 'lesson_credit';
    const purchaseRules = input.introductoryOffer
      ? {
          ...offering,
          allowedFirstPurchases: offering.allowedFirstPurchases.filter(
            (option) => option !== 'first_lesson',
          ),
          defaultFirstPurchase:
            offering.defaultFirstPurchase === 'first_lesson'
              ? (offering.allowedFirstPurchases.find(
                  (option) => option !== 'first_lesson',
                ) ?? offering.defaultFirstPurchase)
              : offering.defaultFirstPurchase,
        }
      : offering;
    const policy = policySnapshotOf(input.config, input.cancellationTerms);
    const payAfterEstimate = lessonCredit
      ? null
      : estimatePayAfter(input.lessons, settings);
    return {
      lessons: input.lessons,
      introductoryOffer: input.introductoryOffer,
      ...(input.offers?.length ? { offers: input.offers } : {}),
      ...(input.nextOffer ? { nextOffer: input.nextOffer } : {}),
      firstPurchaseOptions: lessonCredit
        ? quoteFirstPurchaseOptions(input.lessons, purchaseRules, availableCreditMinor)
        : [],
      payAfterEstimate,
      payAfterTerms: payAfterEstimate ? payAfterTermsOf(policy, payAfterEstimate) : null,
      lessonCreditTerms: lessonCredit ? lessonCreditTermsOf(policy) : null,
      skippedForClosure: input.skippedForClosure,
      slotQuoteVersion: input.slotQuoteVersion,
      policy,
      pricing: input.pricing,
    };
  }

  private async replayed(hold: HoldRow, guardianAccountId: string) {
    if (hold.createdByAccountId !== guardianAccountId) {
      throw new ConflictException('Operation key already used');
    }
    return this.withClassroom(hold);
  }

  /** The hold with its enrollment and classroom state. A pure read: provisioning runs elsewhere. */
  private async withClassroom(hold: HoldRow) {
    const enrollment = await this.prisma.tutoringEnrollment.findUnique({
      where: { orgId_holdId: { orgId: hold.orgId, holdId: hold.id } },
      select: { id: true, classroomId: true, provisioningStatus: true },
    });
    if (!enrollment) {
      const vm = toHoldVM(hold);
      if (hold.status === 'held' && hold.expiresAt > new Date()) return vm;
      // TASK-006: a paid hold that lapsed kept the money as
      // credit; the family is offered another time for the same learner and
      // subject. A lapsed pay-after hold may have a staff approval (TASK-023).
      if (hold.paymentOption === 'pay_after') {
        const approval = await this.prisma.auditEvent.findFirst({
          where: {
            orgId: hold.orgId,
            targetId: hold.billingFamilyId,
            action: billingAction('pay_after_past_due_approved'),
            afterValues: { path: ['holdId'], equals: hold.id },
          },
          select: { id: true },
        });
        if (approval) {
          if (vm.status === 'held') vm.status = 'expired';
          vm.approvedRebooking = {
            learnerProfileId: hold.learnerProfileId,
            subjectId: hold.subjectId,
          };
        }
        return vm;
      }
      const checkout = await this.prisma.bookingCheckoutAttempt.findUnique({
        where: { orgId_holdId: { orgId: hold.orgId, holdId: hold.id } },
        select: { settlementOutcome: true },
      });
      if (checkout?.settlementOutcome === 'credit_only')
        vm.replacementBooking = {
          learnerProfileId: hold.learnerProfileId,
          subjectId: hold.subjectId,
        };
      return vm;
    }
    return toHoldVM(hold, enrollment.id, classroomOf(enrollment));
  }

  private async findAuthorized(authUserId: string, orgId: string, holdId: string) {
    const hold = await this.prisma.bookingHold.findFirst({
      where: { orgId, id: holdId },
    });
    if (!hold) throw new NotFoundException('Booking not found');
    await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId: hold.billingFamilyId,
    });
    return hold;
  }
}
