import {
  assertFamilyCurrencyAvailable,
  familyBillingCurrency,
  familyPricingFor,
  familyWaitingFor,
} from '@iconicedu/api/modules/billing/family-currency';
import { parseGradeLevel, type BookingOptionsVM } from '@iconicedu/shared-types';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  BookableTutorsVM,
  TutorCodeLookupVM,
  WeekdayVM,
  WeeklySlotSearchVM,
  WeeklySlotVM,
} from '@iconicedu/shared-types';
import {
  getLocalDate,
  getLocalTime,
  isValidTimezone,
  toUtcFromLocal,
} from '@iconicedu/utils';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { readEffectiveLessonQuotes } from '@iconicedu/api/modules/billing/tutoring-pricing-reader';
import {
  appliedOffersOf,
  offerRulesOf,
  offersByDate,
  readAcademyFamilyOffer,
  readOfferContext,
} from '@iconicedu/api/modules/billing/automatic-offers.reader';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { readBookingConfiguration } from './booking-configuration';
import { BOOKING_FUNNEL_EVENTS, BookingFunnel } from './booking-funnel';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import {
  readBookingLearnerContext,
  readStaffBookingLearnerContext,
} from './booking-learner-context';
import { readBookingOccupancy } from './booking-occupancy-reader';
import { earliestFirstLessonAt, newClassNoticeDaysOf } from './booking-notice';
import { bookingHorizonEnd } from './booking-quote';
import { readTutorAvailability } from './tutor-availability-reader';
import { resolveTutorCode } from './tutor-codes';
import { fitsWeeklyCommitment } from './tutor-workload';
import { findWeeklySlotCandidates, WEEKDAYS } from './weekly-slot-candidates';
import { billingDatesOf, priceLessons, slotQuoteVersion } from './weekly-slot-pricing';
import { bookableTutorExistsSql } from '@iconicedu/api/modules/billing/subject-setup';
import { readTutorBookingTermsForTutors } from './tutor-booking-terms';
import { applyIntroductoryOffer, mayUseIntroductoryOffer } from './introductory-offer';
import { readTutorPay } from '@iconicedu/api/modules/billing/tutor-pay-fx';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SlotSearchQuery {
  learnerProfileId: string;
  subjectId: string;
  /** First day of the week to show, in the family's display timezone. */
  weekStart: string;
  displayTimezone: string;
  tutorCode?: string;
  /** Only this tutor's times (browse by teacher). Ignored when tutorCode is given. */
  tutorProfileId?: string;
  afterTutorProfileId?: string;
}

/** Tutors are listed a page at a time; the picker shows at most this many. */
const BOOKABLE_TUTOR_PAGES = 4;

/** The automatic offers in a slot's lesson prices, or nothing when none apply. */
function offersOfSlot(
  offers: ReturnType<typeof offersByDate>,
  lessons: readonly { billingDate: string }[],
) {
  const dates = new Set(lessons.map((lesson) => lesson.billingDate));
  const applied = appliedOffersOf(
    new Map([...offers].filter(([date]) => dates.has(date))),
  );
  return applied.length ? { offers: applied } : {};
}

export function utcDay(now: Date) {
  return new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
}

export function displayWeekday(startAt: string, timezone: string): WeekdayVM {
  const date = getLocalDate(startAt, timezone)!;
  return WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;
}

/**
 * Active catalog subjects a family cannot book yet (no qualified tutor or no
 * offering), in catalog order: booking offers these as class requests.
 */
export function requestableSubjectsOf(
  catalog: BookingOptionsVM['requestableSubjects'],
  bookable: Array<{ subjectId: string }>,
): BookingOptionsVM['requestableSubjects'] {
  const bookableIds = new Set(bookable.map((subject) => subject.subjectId));
  return catalog.filter((subject) => !bookableIds.has(subject.subjectId));
}

@Injectable()
export class BookingSlotsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly funnel?: BookingFunnel,
  ) {}

  /**
   * What the signup flow offers (TASK-003): the learners this guardian can
   * book for, whether each still needs a grade, and the subjects open for
   * booking. A subject is listed only when it has an offering and at least
   * one active tutor teaches it with one-to-one availability; families send a
   * class request for any other subject. The learner's grade is not checked
   * here, so a listed subject can still find no tutor for that grade.
   */
  /**
   * REQ-001: the guardian adds a learner's missing grade inside the booking
   * flow instead of leaving it for their profile. Only a missing grade is set
   * here; changing one stays in the learner's profile, where staff see it.
   * Returns the refreshed options so the flow continues with the new grade.
   */
  async setLearnerGrade(
    authUserId: string,
    orgId: string,
    learnerProfileId: string,
    gradeLevel: string,
  ): Promise<BookingOptionsVM> {
    const grade = parseGradeLevel(gradeLevel);
    if (!grade) throw new BadRequestException('Choose a grade from the list.');
    const learner = await readBookingLearnerContext(this.prisma, {
      authUserId,
      orgId,
      learnerProfileId,
    });
    if (learner.status === 'ready')
      throw new ConflictException({
        code: 'grade_already_set',
        message: 'This learner already has a grade. Change it in their profile.',
      });
    // A soft-deleted row keeps the (org, profile) key: revive it rather than insert.
    const written = await this.prisma.$executeRaw`
      insert into public.child_profile_grade_level
        (org_id, profile_id, grade_id, grade_label, created_by, updated_by)
      values (${orgId}::uuid, ${learnerProfileId}::uuid, ${grade}, ${grade},
              ${learner.guardianAccountId}::uuid, ${learner.guardianAccountId}::uuid)
      on conflict (org_id, profile_id) do update
         set grade_id = excluded.grade_id, grade_label = excluded.grade_label,
             updated_by = excluded.updated_by, updated_at = now(),
             deleted_at = null, deleted_by = null
       where child_profile_grade_level.deleted_at is not null
    `;
    if (written !== 1)
      throw new ConflictException({
        code: 'grade_already_set',
        message: 'This learner already has a grade. Change it in their profile.',
      });
    return this.options(authUserId, orgId);
  }

  async options(authUserId: string, orgId: string): Promise<BookingOptionsVM> {
    const learners = await this.prisma.$queryRaw<BookingOptionsVM['learners']>`
      select distinct on (profile.id) profile.id as "learnerProfileId",
             coalesce(nullif(profile.display_name, ''), profile.first_name) as "displayName",
             (grade.grade_id is null) as "gradeRequired"
        from public.accounts guardian
        join public.family_links link on link.org_id = guardian.org_id
         and link.guardian_account_id = guardian.id and link.deleted_at is null
         and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
        join public.families family on family.org_id = link.org_id
         and family.id = link.family_id and family.deleted_at is null
        join public.accounts learner on learner.org_id = link.org_id
         and learner.id = link.child_account_id and learner.deleted_at is null
         and learner.status in ('active', 'invited')
        join public.profiles profile on profile.org_id = learner.org_id
         and profile.account_id = learner.id and profile.kind = 'child' and profile.deleted_at is null
        join public.child_profiles child on child.org_id = profile.org_id
         and child.profile_id = profile.id and child.deleted_at is null
        left join public.child_profile_grade_level grade on grade.org_id = child.org_id
         and grade.profile_id = child.profile_id and grade.deleted_at is null
       where guardian.org_id = ${orgId}::uuid and guardian.auth_user_id = ${authUserId}::uuid
         and guardian.status = 'active' and guardian.deleted_at is null
         and learner.id <> guardian.id
         and exists (
           select 1 from public.profiles guardian_profile
            where guardian_profile.org_id = guardian.org_id
              and guardian_profile.account_id = guardian.id
              and guardian_profile.kind = 'guardian' and guardian_profile.deleted_at is null
         )
       order by profile.id
    `;
    const subjects = await this.prisma.$queryRaw<BookingOptionsVM['subjects']>`
      select subject.id as "subjectId", subject.subject as name,
             offering.default_payment_option as "paymentOption"
        from public.org_subject_catalog subject
        join lateral (
          select default_payment_option
            from public.tutoring_class_offerings offering
           where offering.org_id = subject.org_id and offering.effective_from <= now()
             and (offering.subject_id = subject.id or offering.subject_id is null)
           order by (offering.subject_id is null), offering.effective_from desc
           limit 1
        ) offering on true
       where subject.org_id = ${orgId}::uuid and subject.is_active and subject.deleted_at is null
         and ${bookableTutorExistsSql()}
         -- Booked classrooms need a default meeting provider (Settings → Classrooms).
         and exists (select 1 from public.org_classroom_defaults classroom
                      where classroom.org_id = subject.org_id
                        and classroom.meeting_provider is not null)
       order by subject.sort_order nulls last, subject.subject
    `;
    const catalog = await this.prisma.$queryRaw<BookingOptionsVM['requestableSubjects']>`
      select subject.id as "subjectId", subject.subject as name
        from public.org_subject_catalog subject
       where subject.org_id = ${orgId}::uuid and subject.is_active and subject.deleted_at is null
       order by subject.sort_order nulls last, subject.subject
    `;
    const settings = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: new Date() } },
      orderBy: { effectiveFrom: 'desc' },
      select: { currency: true },
    });
    const familyOffer = await readAcademyFamilyOffer(this.prisma, orgId, new Date());
    const unavailableCurrency = settings
      ? await this.waitingCurrency(authUserId, orgId, settings.currency)
      : null;
    return {
      currency: settings?.currency ?? null,
      learners: learners.sort((a, b) =>
        (a.displayName ?? '').localeCompare(b.displayName ?? ''),
      ),
      // ADR-043 §3: while the family waits for its currency, every subject is a request.
      ...(unavailableCurrency
        ? { subjects: [], requestableSubjects: catalog, unavailableCurrency }
        : { subjects, requestableSubjects: requestableSubjectsOf(catalog, subjects) }),
      ...(familyOffer ? { familyOffer } : {}),
    };
  }

  /** The currency the guardian's families wait for, when none of them can book yet. */
  private async waitingCurrency(
    authUserId: string,
    orgId: string,
    academyCurrency: string,
  ) {
    const families = await this.prisma.$queryRaw<Array<{ familyId: string }>>`
      select distinct link.family_id as "familyId"
        from public.accounts guardian
        join public.family_links link on link.org_id = guardian.org_id
         and link.guardian_account_id = guardian.id and link.deleted_at is null
         and link.child_account_id <> guardian.id
         and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
       where guardian.org_id = ${orgId}::uuid and guardian.auth_user_id = ${authUserId}::uuid
         and guardian.deleted_at is null
    `;
    const waiting = await Promise.all(
      families.map(({ familyId }) =>
        familyWaitingFor(this.prisma, { orgId, familyId, academyCurrency }),
      ),
    );
    return waiting.length && waiting.every(Boolean) ? waiting[0]! : null;
  }

  async lookupTutorCode(
    authUserId: string,
    orgId: string,
    input: { learnerProfileId: string; code: string },
  ): Promise<TutorCodeLookupVM> {
    const learner = await readBookingLearnerContext(this.prisma, {
      authUserId,
      orgId,
      learnerProfileId: input.learnerProfileId,
    });
    const tutor = await resolveTutorCode(this.prisma, {
      orgId,
      accountId: learner.guardianAccountId,
      rawCode: input.code,
    });
    if (!tutor)
      throw new NotFoundException(
        'That tutor code is not valid. Check it or find a weekly time instead.',
      );
    return { tutorProfileId: tutor.tutorProfileId, displayName: tutor.displayName };
  }

  async search(
    authUserId: string,
    orgId: string,
    query: SlotSearchQuery,
  ): Promise<WeeklySlotSearchVM> {
    const result = await this.searchSlots(authUserId, orgId, query);
    this.funnel?.forUser(authUserId, BOOKING_FUNNEL_EVENTS.slotsSearched, {
      orgId,
      subjectId: query.subjectId,
      status: result.status,
      slotCount: result.status === 'ready' ? result.slots.length : 0,
      tutorCode: Boolean(query.tutorCode),
      chosenTutor: Boolean(query.tutorProfileId),
    });
    return result;
  }

  /**
   * Browse by teacher: the tutors who teach this subject at the learner's grade
   * and publish one-to-one weekly availability. The slot search already shows
   * these tutors' names, so listing them reveals nothing new.
   */
  async tutors(
    authUserId: string,
    orgId: string,
    query: { learnerProfileId: string; subjectId: string },
  ): Promise<BookableTutorsVM> {
    const learner = await readBookingLearnerContext(this.prisma, {
      authUserId,
      orgId,
      learnerProfileId: query.learnerProfileId,
    });
    return this.listTutors(orgId, query.subjectId, learner);
  }

  /** TASK-033: the same tutor list for staff booking on a family's behalf. */
  async tutorsForFamily(
    authUserId: string,
    orgId: string,
    query: { learnerProfileId: string; subjectId: string },
  ): Promise<BookableTutorsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const learner = await readStaffBookingLearnerContext(this.prisma, {
      orgId,
      learnerProfileId: query.learnerProfileId,
    });
    return this.listTutors(orgId, query.subjectId, learner);
  }

  private async listTutors(
    orgId: string,
    subjectId: string,
    learner: { status: string; gradeId?: string | null },
  ): Promise<BookableTutorsVM> {
    if (learner.status === 'grade_required' || !learner.gradeId)
      return { status: 'grade_required' };
    const config = await readBookingConfiguration(this.prisma, {
      orgId,
      subjectId,
      onDate: utcDay(new Date()),
    });
    if (!config) return { status: 'not_offered' };
    const tutors: { tutorProfileId: string; displayName: string }[] = [];
    let after: string | undefined;
    for (let page = 0; page < BOOKABLE_TUTOR_PAGES; page += 1) {
      const result = await readTutorAvailability(this.prisma, {
        orgId,
        subjectId,
        gradeId: learner.gradeId,
        afterTutorProfileId: after,
      });
      for (const tutor of result.tutors)
        tutors.push({
          tutorProfileId: tutor.tutorProfileId,
          displayName: tutor.tutorDisplayName,
        });
      if (!result.nextTutorProfileId) break;
      after = result.nextTutorProfileId;
    }
    tutors.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return { status: 'ready', tutors };
  }

  /** TASK-033: staff search times for a family's learner, as the family would. */
  async searchForFamily(
    authUserId: string,
    orgId: string,
    query: SlotSearchQuery,
  ): Promise<WeeklySlotSearchVM> {
    const staffAccountId = await requireBillingStaff(authUserId, orgId, 'billing.view');
    return this.searchSlots(authUserId, orgId, query, staffAccountId);
  }

  private async searchSlots(
    authUserId: string,
    orgId: string,
    query: SlotSearchQuery,
    staffAccountId?: string,
  ): Promise<WeeklySlotSearchVM> {
    if (!isValidTimezone(query.displayTimezone))
      throw new BadRequestException('Invalid display timezone');
    const learner = staffAccountId
      ? {
          ...(await readStaffBookingLearnerContext(this.prisma, {
            orgId,
            learnerProfileId: query.learnerProfileId,
          })),
          guardianAccountId: staffAccountId,
        }
      : await readBookingLearnerContext(this.prisma, {
          authUserId,
          orgId,
          learnerProfileId: query.learnerProfileId,
        });
    if (learner.status === 'grade_required') return { status: 'grade_required' };

    const now = new Date();
    const config = await readBookingConfiguration(this.prisma, {
      orgId,
      subjectId: query.subjectId,
      onDate: utcDay(now),
    });
    if (!config) return { status: 'not_offered' };
    const { settings, offering } = config;
    if (learner.billingFamilyIds.length === 1)
      await assertFamilyCurrencyAvailable(this.prisma, {
        orgId,
        familyId: learner.billingFamilyIds[0]!,
        academyCurrency: settings.currency,
        forStaff: Boolean(staffAccountId),
      });

    let tutorProfileId: string | undefined;
    if (query.tutorCode) {
      const tutor = await resolveTutorCode(this.prisma, {
        orgId,
        accountId: learner.guardianAccountId,
        rawCode: query.tutorCode,
      });
      if (!tutor)
        throw new NotFoundException(
          'That tutor code is not valid. Check it or find a weekly time instead.',
        );
      tutorProfileId = tutor.tutorProfileId;
    } else if (query.tutorProfileId) {
      // The availability read only returns this tutor if they teach the subject and grade.
      tutorProfileId = query.tutorProfileId;
    }

    const weekStartAt = toUtcFromLocal(query.weekStart, '00:00', query.displayTimezone);
    if (!weekStartAt) throw new BadRequestException('Invalid week start');
    const weekEndDate = new Date(Date.parse(`${query.weekStart}T00:00:00Z`) + 7 * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const searchEnd = new Date(
      toUtcFromLocal(weekEndDate, '00:00', query.displayTimezone)!,
    );
    // Notice is checked per tutor below, in their timezone; nothing before now is offered.
    const noticeDays = newClassNoticeDaysOf(config);
    const searchStart = new Date(Math.max(Date.parse(weekStartAt), now.getTime()));
    const empty: WeeklySlotSearchVM = {
      status: 'ready',
      weekStart: query.weekStart,
      displayTimezone: query.displayTimezone,
      slots: [],
      nextTutorCursor: null,
    };
    const latestBookableStart = now.getTime() + offering.bookingHorizonWeeks * 7 * DAY_MS;
    if (searchEnd <= searchStart || searchStart.getTime() > latestBookableStart)
      return empty;

    const { tutors, nextTutorProfileId } = await readTutorAvailability(this.prisma, {
      orgId,
      subjectId: query.subjectId,
      gradeId: learner.gradeId,
      tutorProfileId,
      afterTutorProfileId: query.afterTutorProfileId,
    });
    if (!tutors.length) return { ...empty, nextTutorCursor: nextTutorProfileId };

    const tutorTerms = await readTutorBookingTermsForTutors(this.prisma, {
      orgId,
      tutorProfileIds: tutors.map((tutor) => tutor.tutorProfileId),
      subjectId: query.subjectId,
      onDate: now,
      offering,
    });
    const introductoryOfferAvailable = await mayUseIntroductoryOffer(this.prisma, {
      orgId,
      learnerProfileId: query.learnerProfileId,
      subjectId: query.subjectId,
    });
    // ADR-023: the same family a hold would charge when the guardian has only one.
    const offerBase = {
      orgId,
      learnerProfileId: query.learnerProfileId,
      billingFamilyId:
        learner.billingFamilyIds.length === 1 ? learner.billingFamilyIds[0] : null,
      settingsAsOf: now,
    };
    const offerContext = await readOfferContext(this.prisma, {
      ...offerBase,
      lesson: { subjectId: query.subjectId, tutorProfileId: '' },
    });
    // ADR-035 phase 3: slots are priced in the family's billing currency.
    const currency = await familyBillingCurrency(this.prisma, {
      orgId,
      familyId: offerBase.billingFamilyId,
      academyCurrency: settings.currency,
    });

    const horizonEnd = bookingHorizonEnd(
      searchEnd.toISOString(),
      offering.bookingHorizonWeeks,
      settings.billingTimezone,
    );
    // From a week before: the weekly commitment counts the whole first week.
    const occupancyFrom = new Date(searchStart.getTime() - 8 * DAY_MS);
    const occupancyTo = new Date(
      horizonEnd.getTime() + offering.durationMinutes * 60_000,
    );
    const occupancy = await readBookingOccupancy(
      this.prisma,
      createSupabaseServiceClient(),
      {
        orgId,
        tutorProfileIds: tutors.map((tutor) => tutor.tutorProfileId),
        learnerProfileId: query.learnerProfileId,
        from: occupancyFrom,
        to: occupancyTo,
      },
    );
    const slots: WeeklySlotVM[] = [];
    for (const tutor of tutors) {
      const terms = tutorTerms.get(tutor.tutorProfileId)!;
      const paymentOption = terms.paymentOption;
      const tutorSearchStart = new Date(
        Math.max(
          searchStart.getTime(),
          earliestFirstLessonAt(now, noticeDays, tutor.timezone).getTime(),
        ),
      );
      if (tutorSearchStart >= searchEnd) continue;
      const candidates = findWeeklySlotCandidates({
        orgId,
        tutorProfileId: tutor.tutorProfileId,
        tutorTimezone: tutor.timezone,
        recurrenceTimezone: query.displayTimezone,
        availability: tutor.availability,
        searchStart: tutorSearchStart,
        searchEnd,
        durationMinutes: offering.durationMinutes,
        horizonEnd,
        closures: occupancy.closures,
        ...occupancy.forTutor(tutor.tutorProfileId),
      });
      if (!candidates.length) continue;
      const teaching = occupancy.teachingFor(
        tutor.tutorProfileId,
        occupancyFrom,
        occupancyTo,
        tutor.timezone,
      );

      // Each slot quotes exactly the lessons a hold on it would quote.
      const trimmed = candidates.map((candidate) => {
        const ownEnd = bookingHorizonEnd(
          candidate.coverage.lessons[0]!.startAt,
          offering.bookingHorizonWeeks,
          settings.billingTimezone,
        ).getTime();
        const within = (lesson: { startAt: string }) =>
          Date.parse(lesson.startAt) <= ownEnd;
        return {
          ...candidate,
          lessons: candidate.coverage.lessons.filter(within),
          skippedForClosure: candidate.coverage.skippedForClosure.filter(within),
        };
      });
      const dates = new Set(
        trimmed.flatMap((candidate) =>
          billingDatesOf(candidate.lessons, settings.billingTimezone),
        ),
      );
      // Each candidate's lessons are on or after its own first lesson, so counting the
      // new class from the earliest date prices every candidate as its hold would.
      const offers = offersByDate(
        offerContext,
        {
          ...offerBase,
          lesson: { subjectId: query.subjectId, tutorProfileId: tutor.tutorProfileId },
          newClassFrom: [...dates].sort()[0],
        },
        [...dates],
      );
      const familyPricing = await familyPricingFor(this.prisma, {
        orgId,
        currency,
        academyCurrency: settings.currency,
        lessonDates: [...dates],
        now,
      });
      const quotes = await readEffectiveLessonQuotes(
        this.prisma.tutoringPricingSetting,
        {
          orgId,
          ...familyPricing,
          subjectId: query.subjectId,
          gradeId: learner.gradeId,
          qualifiedTutorProfileId: tutor.tutorProfileId,
          quotedAt: now,
          baseMinutes: offering.baseMinutes,
          lessonMinutes: offering.durationMinutes,
          offerRules: offerRulesOf(offers),
          pay: await readTutorPay(this.prisma, {
            orgId,
            tutorProfileId: tutor.tutorProfileId,
            billingCurrency: currency,
            academyCurrency: settings.currency,
            lessonDates: [...dates],
            now,
          }),
        },
        [...dates],
      );

      for (const candidate of trimmed) {
        const priced = priceLessons(candidate.lessons, settings.billingTimezone, quotes);
        if (!priced?.lessons.length) continue;
        let { lessons, pricing } = priced;
        const offerType = terms.introductoryOffer;
        const introductoryOffer =
          offerType !== 'none' && introductoryOfferAvailable
            ? applyIntroductoryOffer(offerType, lessons, pricing)
            : null;
        if (introductoryOffer) {
          lessons = introductoryOffer.lessons;
          pricing = introductoryOffer.pricing;
        }
        if (
          !fitsWeeklyCommitment({
            lessons,
            tutorTimezone: tutor.timezone,
            weeklyCommitmentHours: tutor.weeklyCommitmentHours,
            teaching,
          })
        )
          continue;
        const firstLocal = getLocalTime(lessons[0]!.startAt, query.displayTimezone)!;
        slots.push({
          tutor: { profileId: tutor.tutorProfileId, displayName: tutor.tutorDisplayName },
          weekday: candidate.weekday,
          tutorLocalTime: candidate.tutorLocalTime,
          tutorTimezone: candidate.tutorTimezone,
          displayWeekday: displayWeekday(lessons[0]!.startAt, query.displayTimezone),
          displayLocalTime: firstLocal,
          recurrenceWeekday: candidate.recurrenceWeekday,
          recurrenceLocalTime: candidate.recurrenceLocalTime,
          recurrenceTimezone: candidate.recurrenceTimezone,
          displayTimeVaries: lessons.some(
            (lesson) =>
              getLocalTime(lesson.startAt, query.displayTimezone) !== firstLocal,
          ),
          durationMinutes: offering.durationMinutes,
          currency: currency,
          paymentOption,
          introductoryOffer: introductoryOffer?.offer.type ?? 'none',
          firstLessonPriceMinor: lessons[0]!.priceMinor,
          lessons,
          ...offersOfSlot(offers, lessons),
          skippedForClosure: candidate.skippedForClosure,
          quoteVersion: slotQuoteVersion({
            tutorProfileId: tutor.tutorProfileId,
            recurrenceWeekday: candidate.recurrenceWeekday,
            recurrenceLocalTime: candidate.recurrenceLocalTime,
            recurrenceTimezone: candidate.recurrenceTimezone,
            currency: currency,
            paymentOption,
            introductoryOffer: introductoryOffer?.offer.type ?? 'none',
            durationMinutes: offering.durationMinutes,
            lessons,
            pricing,
          }),
        });
      }
    }

    slots.sort(
      (a, b) =>
        a.lessons[0]!.startAt.localeCompare(b.lessons[0]!.startAt) ||
        a.tutor.profileId.localeCompare(b.tutor.profileId),
    );
    return { ...empty, slots, nextTutorCursor: nextTutorProfileId };
  }
}
