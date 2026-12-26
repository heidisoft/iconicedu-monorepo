import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CLASS_OFFER_NAME_HINT_MAX,
  CLASS_OFFER_NOTE_MAX,
  type ChooseClassOfferChildResultVM,
  type ClassOfferChildVM,
  type ClassOfferStatus,
  type ClassOfferTimesQuery,
  type ClassOfferTimesVM,
  type ClassOfferVM,
  type CreateClassOfferPayload,
  type FamilyClassOfferVM,
  type FamilyClassOffersVM,
  type StaffClassOffersVM,
  type TutorClassOfferVM,
  type TutorClassOffersVM,
  type WeekdayVM,
} from '@iconicedu/shared-types';
import { isValidTimezone, toUtcFromLocal } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import {
  enqueueBillingNotice,
  enqueueProfileBillingNotice,
} from '@iconicedu/api/modules/billing/billing-notice-event';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { readBillingStaffProfileIds } from '@iconicedu/api/modules/billing/tutor-rate-notices';
import {
  readTutorOptionRows,
  readTutorSubjects,
  resolveOfferClassesSettings,
  resolveTutorOption,
  TUTOR_OPTION_REFUSALS,
} from '@iconicedu/api/lib/tutor-options/tutor-options';
import { requireGuardianForFamily } from './booking-access';
import { readBookingConfiguration } from './booking-configuration';
import { bookingLockKeys, takeBookingLocks } from './booking-conflict-guard';
import { BookingHoldsService, isExclusionViolation } from './booking-holds.service';
import {
  earliestFirstLessonAt,
  meetsNewClassNotice,
  newClassNoticeDaysOf,
} from './booking-notice';
import { readBookingOccupancy } from './booking-occupancy-reader';
import { bookingHorizonEnd } from './booking-quote';
import { utcDay } from './booking-slots.service';
import { readTutorAvailability } from './tutor-availability-reader';
import { requireTutorAccount, type TutorAccount } from './tutor-account';
import { fitsWeeklyCommitment } from './tutor-workload';
import { findWeeklySlotCandidates } from './weekly-slot-candidates';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, '$queryRaw' | 'orgClosure'>;

const REQUEST_SOURCE = 'class-offers';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_LIMIT = 100;
/** Ended offers stay on the family's list this long. */
const FAMILY_HISTORY_MS = 14 * DAY_MS;
const OPEN_STATUSES: readonly ClassOfferStatus[] = [
  'awaiting_staff',
  'awaiting_family',
  'chosen',
];

interface OfferRow {
  offerId: string;
  orgId: string;
  familyId: string;
  familyName: string | null;
  tutorProfileId: string;
  tutorName: string | null;
  subjectId: string;
  subjectName: string | null;
  gradeId: string;
  gradeLabel: string | null;
  firstLessonAt: Date;
  durationMinutes: number;
  recurrenceWeekday: WeekdayVM;
  recurrenceLocalTime: string;
  recurrenceTimezone: string;
  childNameHint: string | null;
  note: string | null;
  status: ClassOfferStatus;
  settings: { staffApproval?: boolean };
  createdAt: Date;
  expiresAt: Date;
  reviewedAt: Date | null;
  declineReason: string | null;
  learnerProfileId: string | null;
  learnerName: string | null;
  holdId: string | null;
  lessonCount: number;
}

interface WeeklyTime {
  firstLessonAt: string;
  endAt: string;
  recurrenceWeekday: WeekdayVM;
  recurrenceLocalTime: string;
  lessons: Array<{ startAt: string; endAt: string }>;
}

function uuidOf(value: unknown, name: string) {
  if (typeof value !== 'string' || !UUID.test(value))
    throw new BadRequestException(`Invalid ${name}`);
  return value;
}

function textOf(value: unknown, max: number, label: string) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max)
    throw new BadRequestException(`Keep the ${label} to ${max} characters.`);
  return text || null;
}

function gradeOf(value: unknown) {
  const grade = typeof value === 'string' ? value.trim() : '';
  if (!grade || grade.length > 100) throw new BadRequestException('Choose a grade.');
  return grade;
}

/** "Ana’s family", "Ana and Ben’s family": by the learners the tutor teaches there. */
export function familyLabelOf(names: readonly string[]) {
  const first = names.map((name) => name.trim().split(/\s+/)[0]!).filter(Boolean);
  if (!first.length) return 'A family you teach';
  const joined =
    first.length === 1
      ? first[0]
      : `${first.slice(0, -1).join(', ')} and ${first[first.length - 1]}`;
  return `${joined}’s family`;
}

/** "Tue 12 Jan, 17:00" in a time zone, for notices. */
function lessonLabel(at: Date, timezone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(at);
}

/**
 * ADR-032 §7: a tutor offers a new weekly class to a family they teach, for a brother
 * or sister. The offer holds the tutor's weekly time with claims that name no learner.
 * The family chooses a child, or adds one first, and the offer becomes an ordinary
 * guardian booking hold (BookingHoldsService.createFromClassOffer), checked out like
 * any booking. Pricing, enrollment, provisioning and the ledger are unchanged.
 */
@Injectable()
export class ClassOffersService {
  now = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly holds: BookingHoldsService,
  ) {}

  // ------------------------------------------------------------------ tutor

  async tutorList(authUserId: string, orgId: string): Promise<TutorClassOffersVM> {
    const tutor = await requireTutorAccount(this.prisma, authUserId, orgId);
    const now = this.now();
    const [families, subjects, rows, grades, profile, offers] = await Promise.all([
      this.taughtFamilies(this.prisma, orgId, tutor.tutorProfileId),
      readTutorSubjects(this.prisma, orgId, tutor.tutorProfileId),
      readTutorOptionRows(this.prisma, orgId, tutor.tutorProfileId),
      this.prisma.$queryRaw<Array<{ gradeId: string; label: string }>>`
        select distinct on (grade.grade_id) grade.grade_id as "gradeId",
               coalesce(nullif(btrim(grade.grade_label), ''), grade.grade_id) as label
          from public.educator_profile_grade_levels grade
         where grade.org_id = ${orgId}::uuid
           and grade.profile_id = ${tutor.tutorProfileId}::uuid
           and grade.deleted_at is null
         order by grade.grade_id
      `,
      this.prisma.$queryRaw<Array<{ timezone: string | null }>>`
        select timezone from public.profiles
         where org_id = ${orgId}::uuid and id = ${tutor.tutorProfileId}::uuid
      `,
      this.readOffers(this.prisma, {
        orgId,
        tutorProfileId: tutor.tutorProfileId,
      }),
    ]);
    const labels = new Map(families.map((family) => [family.familyId, family.label]));
    const timezone = profile[0]?.timezone;
    return {
      families: families.map((family) => ({
        ...family,
        hasWaitingOffer: offers.some(
          (offer) =>
            offer.familyId === family.familyId && OPEN_STATUSES.includes(offer.status),
        ),
      })),
      subjects: subjects.map((subject) => ({
        subjectId: subject.id,
        name: subject.name,
        allowed: resolveTutorOption(
          rows,
          'offer_classes',
          { tutorProfileId: tutor.tutorProfileId, subjectId: subject.id },
          now,
        ).enabled,
      })),
      grades,
      timezone: timezone && isValidTimezone(timezone) ? timezone : 'UTC',
      offers: offers.map(
        (offer): TutorClassOfferVM => ({
          ...this.toVM(offer),
          familyLabel: labels.get(offer.familyId) ?? 'A family you taught',
        }),
      ),
    };
  }

  /** Weekly times the tutor can offer, from the same search families use. */
  async tutorTimes(
    authUserId: string,
    orgId: string,
    query: ClassOfferTimesQuery,
  ): Promise<ClassOfferTimesVM> {
    const tutor = await requireTutorAccount(this.prisma, authUserId, orgId);
    const familyId = uuidOf(query?.familyId, 'familyId');
    const subjectId = uuidOf(query?.subjectId, 'subjectId');
    const gradeId = gradeOf(query?.gradeId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(query?.weekStart ?? ''))
      throw new BadRequestException('Invalid week start');
    await this.requireTaughtFamily(this.prisma, orgId, tutor, familyId);
    const now = this.now();
    const rows = await readTutorOptionRows(this.prisma, orgId, tutor.tutorProfileId);
    const target = { tutorProfileId: tutor.tutorProfileId, subjectId };
    const timezone = await this.tutorTimezone(this.prisma, orgId, tutor);
    if (!resolveTutorOption(rows, 'offer_classes', target, now).enabled)
      return { unavailable: 'not_allowed', durationMinutes: 0, timezone, times: [] };
    const weekStart = toUtcFromLocal(query.weekStart, '00:00', timezone);
    if (!weekStart) throw new BadRequestException('Invalid week start');
    const weekEndDate = new Date(Date.parse(`${query.weekStart}T00:00:00Z`) + 7 * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const planned = await this.weeklyTimes(this.prisma, {
      orgId,
      tutorProfileId: tutor.tutorProfileId,
      subjectId,
      gradeId,
      from: new Date(Math.max(Date.parse(weekStart), now.getTime())),
      to: new Date(toUtcFromLocal(weekEndDate, '00:00', timezone)!),
      now,
    });
    return {
      unavailable: planned.unavailable,
      durationMinutes: planned.durationMinutes,
      timezone,
      times: planned.times.map(({ lessons, ...time }) => ({
        ...time,
        lessonCount: lessons.length,
      })),
    };
  }

  async offer(
    authUserId: string,
    orgId: string,
    input: CreateClassOfferPayload,
  ): Promise<TutorClassOfferVM> {
    const tutor = await requireTutorAccount(this.prisma, authUserId, orgId);
    const operationKey =
      typeof input?.operationKey === 'string' ? input.operationKey : '';
    if (operationKey.length < 8 || operationKey.length > 200)
      throw new BadRequestException('Invalid operationKey');
    const familyId = uuidOf(input.familyId, 'familyId');
    const subjectId = uuidOf(input.subjectId, 'subjectId');
    const gradeId = gradeOf(input.gradeId);
    const firstLessonAt = new Date(
      typeof input.firstLessonAt === 'string' ? input.firstLessonAt : '',
    );
    if (!Number.isFinite(firstLessonAt.getTime()))
      throw new BadRequestException('Choose one of the times shown.');
    const childNameHint = textOf(input.childNameHint, CLASS_OFFER_NAME_HINT_MAX, 'name');
    const note = textOf(input.note, CLASS_OFFER_NOTE_MAX, 'note');

    let offerId: string;
    try {
      offerId = await this.prisma.$transaction(
        async (tx) => {
          const replay = await tx.tutoringClassOffer.findUnique({
            where: { orgId_operationKey: { orgId, operationKey } },
          });
          if (replay) {
            if (replay.proposedByAccountId !== tutor.accountId)
              throw new ConflictException('That operation key belongs to another offer.');
            return replay.id;
          }
          await this.requireTaughtFamily(tx, orgId, tutor, familyId);
          const now = this.now();
          const rows = await readTutorOptionRows(tx, orgId, tutor.tutorProfileId);
          const target = { tutorProfileId: tutor.tutorProfileId, subjectId };
          if (!resolveTutorOption(rows, 'offer_classes', target, now).enabled)
            throw new ForbiddenException(TUTOR_OPTION_REFUSALS.offer_classes);
          const settings = resolveOfferClassesSettings(rows, target, now);
          await takeBookingLocks(
            tx,
            bookingLockKeys(orgId, {
              tutorProfileIds: [tutor.tutorProfileId],
              learnerProfileIds: [],
            }),
          );
          await tx.$queryRaw`select public.expire_class_offers(${orgId}::uuid)`;
          const [open] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.tutoring_class_offers
             where org_id = ${orgId}::uuid and family_id = ${familyId}::uuid
               and tutor_profile_id = ${tutor.tutorProfileId}::uuid
               and status in ('awaiting_staff', 'awaiting_family', 'chosen')
             limit 1
          `;
          if (open)
            throw new ConflictException(
              'You already have an open offer for this family. Withdraw it or wait for their answer.',
            );
          const planned = await this.weeklyTimes(tx, {
            orgId,
            tutorProfileId: tutor.tutorProfileId,
            subjectId,
            gradeId,
            from: firstLessonAt,
            to: new Date(firstLessonAt.getTime() + 1),
            now,
          });
          if (planned.unavailable === 'not_offered')
            throw new ConflictException('This subject isn’t open for booking.');
          const time = planned.times.find(
            (candidate) =>
              Date.parse(candidate.firstLessonAt) === firstLessonAt.getTime(),
          );
          if (!time || !planned.config)
            throw new ConflictException(
              'That weekly time is no longer free. Choose another.',
            );
          const timezone = await this.tutorTimezone(tx, orgId, tutor);
          const expiresAt = new Date(
            now.getTime() + planned.config.settings.staffHoldHours * 60 * 60_000,
          );
          const status: ClassOfferStatus = settings.staffApproval
            ? 'awaiting_staff'
            : 'awaiting_family';
          const offer = await tx.tutoringClassOffer.create({
            data: {
              orgId,
              familyId,
              tutorProfileId: tutor.tutorProfileId,
              subjectId,
              gradeId,
              firstLessonAt: new Date(time.firstLessonAt),
              durationMinutes: planned.durationMinutes,
              recurrenceWeekday: time.recurrenceWeekday,
              recurrenceLocalTime: time.recurrenceLocalTime,
              recurrenceTimezone: timezone,
              childNameHint,
              note,
              status,
              settings: settings as unknown as Prisma.InputJsonValue,
              expiresAt,
              proposedByAccountId: tutor.accountId,
              operationKey,
              createdAt: now,
            },
          });
          await tx.$executeRaw`
            insert into public.booking_occurrence_claims
              (org_id, class_offer_id, tutor_profile_id, learner_profile_id, slot)
            select ${orgId}::uuid, ${offer.id}::uuid, ${tutor.tutorProfileId}::uuid, null,
                   tstzrange(lesson.start_at, lesson.end_at, '[)')
              from unnest(${time.lessons.map((lesson) => lesson.startAt)}::timestamptz[],
                          ${time.lessons.map((lesson) => lesson.endAt)}::timestamptz[])
                   as lesson(start_at, end_at)
          `;
          await recordBillingAudit(tx, {
            orgId,
            actorKind: 'tutor',
            actorId: tutor.accountId,
            action: 'class_offer_created',
            targetId: familyId,
            reason: 'New class offered by the tutor',
            requestSource: REQUEST_SOURCE,
            beforeValues: {},
            afterValues: {
              offerId: offer.id,
              status,
              subjectId,
              gradeId,
              firstLessonAt: time.firstLessonAt,
              lessons: time.lessons.length,
              expiresAt: expiresAt.toISOString(),
            },
          });
          const [row] = await this.readOffers(tx, { orgId, offerId: offer.id });
          if (status === 'awaiting_family')
            await this.tellFamilyReceived(
              tx,
              row!,
              planned.config.settings.billingTimezone,
            );
          else await this.tellStaffApprovalNeeded(tx, row!, tutor);
          return offer.id;
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    } catch (error) {
      if (isExclusionViolation(error))
        throw new ConflictException('That weekly time was just taken. Choose another.');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('You already have an open offer for this family.');
      throw error;
    }
    return this.tutorVM(orgId, tutor, offerId);
  }

  async withdrawByTutor(
    authUserId: string,
    orgId: string,
    rawOfferId: string,
  ): Promise<TutorClassOfferVM> {
    const offerId = uuidOf(rawOfferId, 'offerId');
    const tutor = await requireTutorAccount(this.prisma, authUserId, orgId);
    await this.prisma.$transaction(async (tx) => {
      const offer = await this.lockOffer(tx, orgId, offerId);
      if (offer.tutorProfileId !== tutor.tutorProfileId)
        throw new NotFoundException('Offer not found');
      await this.end(tx, offer, 'withdrawn', {
        actorKind: 'tutor',
        actorId: tutor.accountId,
        reason: 'Withdrawn by the tutor',
      });
    });
    return this.tutorVM(orgId, tutor, offerId);
  }

  // ----------------------------------------------------------------- family

  async familyList(
    authUserId: string,
    orgId: string,
    familyId: string,
  ): Promise<FamilyClassOffersVM> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const since = new Date(this.now().getTime() - FAMILY_HISTORY_MS);
    const rows = (await this.readOffers(this.prisma, { orgId, familyId })).filter(
      (row) =>
        this.familyHasSeen(row) &&
        (OPEN_STATUSES.includes(row.status) || row.createdAt >= since),
    );
    return { offers: await this.familyVMs(orgId, familyId, rows) };
  }

  /**
   * The family chose a child (existing, or just added) for the offer: it becomes an
   * ordinary booking hold for the same weekly time, which they check out as usual.
   */
  async chooseChild(
    authUserId: string,
    orgId: string,
    familyId: string,
    rawOfferId: string,
    input: { learnerProfileId?: unknown },
  ): Promise<ChooseClassOfferChildResultVM> {
    const offerId = uuidOf(rawOfferId, 'offerId');
    const learnerProfileId = uuidOf(input?.learnerProfileId, 'learnerProfileId');
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const [offer] = await this.readOffers(this.prisma, { orgId, offerId });
    if (!offer || offer.familyId !== familyId || !this.familyHasSeen(offer))
      throw new NotFoundException('Offer not found');
    // Asked again (a second tap): the same booking.
    if (offer.status === 'chosen' && offer.holdId) {
      if (offer.learnerProfileId !== learnerProfileId)
        throw new ConflictException(
          'This offer is already being booked for another child.',
        );
      return {
        offer: (await this.familyVMs(orgId, familyId, [offer]))[0]!,
        holdId: offer.holdId,
      };
    }
    if (offer.status !== 'awaiting_family')
      throw new ConflictException(this.notOpen(offer.status));
    const child = (await this.readChildren(this.prisma, orgId, familyId, [offer])).find(
      (row) => row.learnerProfileId === learnerProfileId,
    );
    if (!child) throw new NotFoundException('That child isn’t in this family.');
    const reason = this.childUnavailable(child, offer);
    if (reason === 'has_class')
      throw new ConflictException(
        `${child.displayName} already has a ${offer.subjectName ?? 'class'} class with this tutor.`,
      );
    if (reason === 'grade_required')
      throw new BadRequestException({
        code: 'grade_required',
        message: `Add ${child.displayName}’s grade first.`,
      });
    // DEC-07: the child's real grade, not the one the tutor was told.
    if (!(await this.tutorTeachesGrade(orgId, offer.tutorProfileId, child.gradeId!)))
      throw new ConflictException({
        code: 'grade_not_taught',
        message: `This tutor doesn’t teach ${child.displayName}’s grade. Ask the academy to book a class for them.`,
      });
    const firstLessonAt = await this.firstBookableLesson(offer);
    const hold = await this.holds.createFromClassOffer(
      authUserId,
      orgId,
      {
        operationKey: `class-offer:${offer.offerId}`,
        learnerProfileId,
        subjectId: offer.subjectId,
        tutorProfileId: offer.tutorProfileId,
        firstLessonAt,
        quoteVersion: '',
        recurrenceWeekday: offer.recurrenceWeekday,
        recurrenceLocalTime: offer.recurrenceLocalTime,
        recurrenceTimezone: offer.recurrenceTimezone,
        billingFamilyId: familyId,
      },
      { offerId: offer.offerId, familyId, expiresAt: offer.expiresAt },
    );
    const [after] = await this.readOffers(this.prisma, { orgId, offerId });
    return {
      offer: (await this.familyVMs(orgId, familyId, [after!]))[0]!,
      holdId: hold.holdId,
    };
  }

  async decline(
    authUserId: string,
    orgId: string,
    familyId: string,
    rawOfferId: string,
    input: { reason?: unknown },
  ): Promise<FamilyClassOfferVM> {
    const offerId = uuidOf(rawOfferId, 'offerId');
    const reason = textOf(input?.reason, CLASS_OFFER_NOTE_MAX, 'reason');
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    await this.prisma.$transaction(async (tx) => {
      const offer = await this.lockOffer(tx, orgId, offerId);
      if (offer.familyId !== familyId || !this.familyHasSeen(offer))
        throw new NotFoundException('Offer not found');
      if (offer.status !== 'awaiting_family')
        throw new ConflictException(this.notOpen(offer.status));
      await this.end(tx, offer, 'declined', {
        actorKind: 'guardian',
        actorId: guardianId,
        reason: reason ?? 'Declined by the family',
        declineReason: reason,
      });
    });
    const [row] = await this.readOffers(this.prisma, { orgId, offerId });
    return (await this.familyVMs(orgId, familyId, [row!]))[0]!;
  }

  // ------------------------------------------------------------------ staff

  async staffList(authUserId: string, orgId: string): Promise<StaffClassOffersVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.readOffers(this.prisma, { orgId });
    return {
      offers: rows.map((row) => ({
        ...this.toVM(row),
        familyId: row.familyId,
        familyName: row.familyName,
      })),
      canReview: await requireBillingStaff(authUserId, orgId, 'billing.operate').then(
        () => true,
        (error: unknown) => {
          if (error instanceof ForbiddenException) return false;
          throw error;
        },
      ),
    };
  }

  async approve(authUserId: string, orgId: string, rawOfferId: string) {
    const offerId = uuidOf(rawOfferId, 'offerId');
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    await this.prisma.$transaction(async (tx) => {
      const offer = await this.lockOffer(tx, orgId, offerId);
      if (offer.status !== 'awaiting_staff')
        throw new ConflictException(this.notOpen(offer.status));
      const now = this.now();
      if (offer.expiresAt.getTime() <= now.getTime())
        throw new ConflictException(this.notOpen('expired'));
      await tx.tutoringClassOffer.update({
        where: { id: offerId },
        data: {
          status: 'awaiting_family',
          reviewedByAccountId: staffId,
          reviewedAt: now,
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'class_offer_approved',
        targetId: offer.familyId,
        reason: 'Approved for the family to answer',
        requestSource: REQUEST_SOURCE,
        beforeValues: { status: offer.status },
        afterValues: { offerId, status: 'awaiting_family' },
      });
      const config = await readBookingConfiguration(tx, {
        orgId,
        subjectId: offer.subjectId,
        onDate: utcDay(now),
      });
      await this.tellFamilyReceived(
        tx,
        offer,
        config?.settings.billingTimezone ?? offer.recurrenceTimezone,
      );
    });
    return this.staffVM(orgId, offerId);
  }

  async staffDecline(
    authUserId: string,
    orgId: string,
    rawOfferId: string,
    input: { reason?: unknown },
  ) {
    const offerId = uuidOf(rawOfferId, 'offerId');
    const reason = textOf(input?.reason, CLASS_OFFER_NOTE_MAX, 'reason');
    if (!reason) throw new BadRequestException('Give the tutor a short reason.');
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    await this.prisma.$transaction(async (tx) => {
      const offer = await this.lockOffer(tx, orgId, offerId);
      if (offer.status !== 'awaiting_staff' && offer.status !== 'awaiting_family')
        throw new ConflictException(this.notOpen(offer.status));
      await this.end(tx, offer, 'declined', {
        actorKind: 'staff',
        actorId: staffId,
        reason,
        declineReason: reason,
      });
    });
    return this.staffVM(orgId, offerId);
  }

  // ---------------------------------------------------------------- helpers

  /**
   * The tutor's weekly times in a subject for a grade, between two instants, each with
   * the lessons a booking hold would cover. The same building blocks as the family
   * slot search, without a learner (there isn't one yet) or prices.
   */
  private async weeklyTimes(
    db: Tx,
    input: {
      orgId: string;
      tutorProfileId: string;
      subjectId: string;
      gradeId: string;
      from: Date;
      to: Date;
      now: Date;
    },
  ) {
    const none = (unavailable: ClassOfferTimesVM['unavailable']) => ({
      unavailable,
      durationMinutes: 0,
      times: [] as WeeklyTime[],
      config: null,
    });
    const config = await readBookingConfiguration(db, {
      orgId: input.orgId,
      subjectId: input.subjectId,
      onDate: utcDay(input.now),
    });
    if (!config) return none('not_offered');
    const { settings, offering } = config;
    const { tutors } = await readTutorAvailability(db, {
      orgId: input.orgId,
      subjectId: input.subjectId,
      gradeId: input.gradeId,
      tutorProfileId: input.tutorProfileId,
    });
    const tutor = tutors[0];
    if (!tutor) return { ...none('no_tutor_hours'), config };
    const ready = {
      unavailable: null,
      durationMinutes: offering.durationMinutes,
      times: [] as WeeklyTime[],
      config,
    };
    const searchStart = new Date(
      Math.max(
        input.from.getTime(),
        earliestFirstLessonAt(
          input.now,
          newClassNoticeDaysOf(config),
          tutor.timezone,
        ).getTime(),
      ),
    );
    const latest = input.now.getTime() + offering.bookingHorizonWeeks * 7 * DAY_MS;
    if (searchStart >= input.to || searchStart.getTime() > latest) return ready;
    const horizonEnd = bookingHorizonEnd(
      input.to.toISOString(),
      offering.bookingHorizonWeeks,
      settings.billingTimezone,
    );
    const occupancyFrom = new Date(searchStart.getTime() - 8 * DAY_MS);
    const occupancyTo = new Date(
      horizonEnd.getTime() + offering.durationMinutes * 60_000,
    );
    const occupancy = await readBookingOccupancy(db, createSupabaseServiceClient(), {
      orgId: input.orgId,
      tutorProfileIds: [tutor.tutorProfileId],
      from: occupancyFrom,
      to: occupancyTo,
    });
    const candidates = findWeeklySlotCandidates({
      orgId: input.orgId,
      tutorProfileId: tutor.tutorProfileId,
      tutorTimezone: tutor.timezone,
      recurrenceTimezone: tutor.timezone,
      availability: tutor.availability,
      searchStart,
      searchEnd: input.to,
      durationMinutes: offering.durationMinutes,
      horizonEnd,
      closures: occupancy.closures,
      ...occupancy.forTutor(tutor.tutorProfileId),
    });
    const teaching = occupancy.teachingFor(
      tutor.tutorProfileId,
      occupancyFrom,
      occupancyTo,
      tutor.timezone,
    );
    for (const candidate of candidates) {
      // The lessons a hold on this time would cover.
      const ownEnd = bookingHorizonEnd(
        candidate.coverage.lessons[0]!.startAt,
        offering.bookingHorizonWeeks,
        settings.billingTimezone,
      ).getTime();
      const lessons = candidate.coverage.lessons
        .filter((lesson) => Date.parse(lesson.startAt) <= ownEnd)
        .map(({ startAt, endAt }) => ({ startAt, endAt }));
      if (
        !lessons.length ||
        !fitsWeeklyCommitment({
          lessons,
          tutorTimezone: tutor.timezone,
          weeklyCommitmentHours: tutor.weeklyCommitmentHours,
          teaching,
        })
      )
        continue;
      ready.times.push({
        firstLessonAt: lessons[0]!.startAt,
        endAt: lessons[0]!.endAt,
        recurrenceWeekday: candidate.recurrenceWeekday,
        recurrenceLocalTime: candidate.recurrenceLocalTime,
        lessons,
      });
    }
    ready.times.sort((a, b) => a.firstLessonAt.localeCompare(b.firstLessonAt));
    return ready;
  }

  /** The first held lesson the family can still start with, given the notice. */
  private async firstBookableLesson(offer: OfferRow) {
    const now = this.now();
    const [config, profile, claims] = await Promise.all([
      readBookingConfiguration(this.prisma, {
        orgId: offer.orgId,
        subjectId: offer.subjectId,
        onDate: utcDay(now),
      }),
      this.prisma.$queryRaw<Array<{ timezone: string | null }>>`
        select timezone from public.profiles
         where org_id = ${offer.orgId}::uuid and id = ${offer.tutorProfileId}::uuid
      `,
      this.prisma.$queryRaw<Array<{ startAt: Date }>>`
        select lower(slot) as "startAt" from public.booking_occurrence_claims
         where org_id = ${offer.orgId}::uuid and class_offer_id = ${offer.offerId}::uuid
           and active
         order by lower(slot)
      `,
    ]);
    if (!config) throw new ConflictException('This subject isn’t open for booking.');
    const timezone = profile[0]?.timezone ?? offer.recurrenceTimezone;
    const first = claims.find((claim) =>
      meetsNewClassNotice(
        claim.startAt.toISOString(),
        now,
        newClassNoticeDaysOf(config),
        timezone,
      ),
    );
    if (!first) throw new ConflictException(this.notOpen('expired'));
    return first.startAt.toISOString();
  }

  private async end(
    tx: Tx,
    offer: OfferRow,
    status: 'declined' | 'withdrawn',
    by: {
      actorKind: 'tutor' | 'guardian' | 'staff';
      actorId: string;
      reason: string;
      declineReason?: string | null;
    },
  ) {
    if (offer.status !== 'awaiting_staff' && offer.status !== 'awaiting_family')
      throw new ConflictException(
        offer.status === 'chosen'
          ? 'The family is booking this class now.'
          : this.notOpen(offer.status),
      );
    const now = this.now();
    await tx.tutoringClassOffer.update({
      where: { id: offer.offerId },
      data: {
        status,
        resolvedAt: now,
        ...(by.actorKind !== 'tutor'
          ? { decidedByAccountId: by.actorId, decidedAt: now }
          : {}),
        ...(by.declineReason ? { declineReason: by.declineReason } : {}),
      },
    });
    await recordBillingAudit(tx, {
      orgId: offer.orgId,
      actorKind: by.actorKind,
      actorId: by.actorId,
      action: status === 'declined' ? 'class_offer_declined' : 'class_offer_withdrawn',
      targetId: offer.familyId,
      reason: by.reason,
      requestSource: REQUEST_SOURCE,
      beforeValues: { status: offer.status },
      afterValues: { offerId: offer.offerId, status },
    });
    if (status === 'declined')
      await tx.$executeRaw`
        select public.enqueue_class_offer_tutor_notice(${offer.offerId}::uuid, 'declined')
      `;
    // The family had been asked: tell them it's off.
    else if (offer.status === 'awaiting_family')
      await enqueueBillingNotice(tx, {
        orgId: offer.orgId,
        dedupeKey: `billing_notice:class_offer:${offer.offerId}:withdrawn`,
        familyId: offer.familyId,
        verb: 'billing.class_offer.withdrawn',
        amountMinor: null,
        currency: null,
        classOfferId: offer.offerId,
        subjectName: offer.subjectName,
        tutorName: offer.tutorName,
      });
  }

  private async tellFamilyReceived(tx: Tx, offer: OfferRow, timezone: string) {
    await enqueueBillingNotice(tx, {
      orgId: offer.orgId,
      dedupeKey: `billing_notice:class_offer:${offer.offerId}:received`,
      familyId: offer.familyId,
      verb: 'billing.class_offer.received',
      amountMinor: null,
      currency: null,
      classOfferId: offer.offerId,
      subjectName: offer.subjectName,
      tutorName: offer.tutorName,
      lessonAt: lessonLabel(offer.firstLessonAt, timezone),
      dueDate: lessonLabel(offer.expiresAt, timezone),
    });
  }

  private async tellStaffApprovalNeeded(tx: Tx, offer: OfferRow, tutor: TutorAccount) {
    const recipientProfileIds = await readBillingStaffProfileIds(
      tx,
      offer.orgId,
      'billing.operate',
      tutor.accountId,
    );
    await enqueueProfileBillingNotice(tx, {
      orgId: offer.orgId,
      dedupeKey: `billing_notice:class_offer:${offer.offerId}:approval_needed`,
      source: { table: 'tutoring_class_offers', id: offer.offerId },
      notice: {
        verb: 'billing.class_offer.approval_needed',
        recipientProfileIds,
        amountMinor: null,
        currency: null,
        classOfferId: offer.offerId,
        classOfferFor: 'staff',
        subjectName: offer.subjectName,
        tutorName: tutor.displayName,
        lessonAt: lessonLabel(offer.firstLessonAt, offer.recurrenceTimezone),
      },
    });
  }

  /** Families the tutor teaches now (an active class), named by those learners. */
  private async taughtFamilies(db: Db, orgId: string, tutorProfileId: string) {
    const rows = await db.$queryRaw<Array<{ familyId: string; names: string[] }>>`
      select enrollment.billing_family_id as "familyId",
             array_agg(distinct learner.display_name order by learner.display_name)
               filter (where learner.display_name is not null) as names
        from public.tutoring_enrollments enrollment
        left join public.profiles learner
          on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
       where enrollment.org_id = ${orgId}::uuid
         and enrollment.tutor_profile_id = ${tutorProfileId}::uuid
         and enrollment.status = 'active'
       group by enrollment.billing_family_id
    `;
    return rows
      .map((row) => ({ familyId: row.familyId, label: familyLabelOf(row.names ?? []) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  /** DEC-08: only a family the tutor teaches now; others come through the invite link. */
  private async requireTaughtFamily(
    db: Db,
    orgId: string,
    tutor: TutorAccount,
    familyId: string,
  ) {
    const [row] = await db.$queryRaw<Array<{ id: string }>>`
      select id from public.tutoring_enrollments
       where org_id = ${orgId}::uuid and billing_family_id = ${familyId}::uuid
         and tutor_profile_id = ${tutor.tutorProfileId}::uuid and status = 'active'
       limit 1
    `;
    if (!row) throw new NotFoundException('You don’t teach this family now.');
  }

  private async tutorTimezone(db: Db, orgId: string, tutor: TutorAccount) {
    const [row] = await db.$queryRaw<Array<{ timezone: string | null }>>`
      select timezone from public.profiles
       where org_id = ${orgId}::uuid and id = ${tutor.tutorProfileId}::uuid
    `;
    return row?.timezone && isValidTimezone(row.timezone) ? row.timezone : 'UTC';
  }

  private async tutorTeachesGrade(
    orgId: string,
    tutorProfileId: string,
    gradeId: string,
  ) {
    const [row] = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.educator_profile_grade_levels
       where org_id = ${orgId}::uuid and profile_id = ${tutorProfileId}::uuid
         and grade_id = ${gradeId} and deleted_at is null
       limit 1
    `;
    return !!row;
  }

  /** The family's children, and the classes each has with the offers' tutors. */
  private async readChildren(
    db: Db,
    orgId: string,
    familyId: string,
    offers: readonly OfferRow[],
  ) {
    const children = await db.$queryRaw<
      Array<{
        learnerProfileId: string;
        displayName: string;
        gradeId: string | null;
        gradeLabel: string | null;
      }>
    >`
      select distinct on (profile.id) profile.id as "learnerProfileId",
             coalesce(profile.display_name, 'Child') as "displayName",
             nullif(btrim(grade.grade_id), '') as "gradeId",
             coalesce(nullif(btrim(grade.grade_label), ''), nullif(btrim(grade.grade_id), ''))
               as "gradeLabel"
        from public.family_links link
        join public.accounts child on child.org_id = link.org_id
         and child.id = link.child_account_id and child.deleted_at is null
         and child.status in ('active', 'invited')
        join public.profiles profile on profile.org_id = child.org_id
         and profile.account_id = child.id and profile.kind = 'child'
         and profile.deleted_at is null
        left join public.child_profile_grade_level grade on grade.org_id = profile.org_id
         and grade.profile_id = profile.id and grade.deleted_at is null
       where link.org_id = ${orgId}::uuid and link.family_id = ${familyId}::uuid
         and link.deleted_at is null
       order by profile.id
    `;
    const tutorIds = [...new Set(offers.map((offer) => offer.tutorProfileId))];
    const classes = tutorIds.length
      ? await db.$queryRaw<
          Array<{ learnerProfileId: string; tutorProfileId: string; subjectId: string }>
        >`
          select learner_profile_id as "learnerProfileId",
                 tutor_profile_id as "tutorProfileId", subject_id as "subjectId"
            from public.tutoring_enrollments
           where org_id = ${orgId}::uuid and tutor_profile_id = any(${tutorIds}::uuid[])
             and status in ('active', 'paused')
        `
      : [];
    return children
      .map((child) => ({
        ...child,
        classes: classes.filter((row) => row.learnerProfileId === child.learnerProfileId),
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  private childUnavailable(
    child: Awaited<ReturnType<ClassOffersService['readChildren']>>[number],
    offer: OfferRow,
  ): ClassOfferChildVM['unavailable'] {
    if (
      child.classes.some(
        (row) =>
          row.tutorProfileId === offer.tutorProfileId &&
          row.subjectId === offer.subjectId,
      )
    )
      return 'has_class';
    return child.gradeId ? null : 'grade_required';
  }

  /** Staff decide first, when they must: the family doesn't see it until then. */
  private familyHasSeen(offer: OfferRow) {
    if (offer.status === 'awaiting_staff') return false;
    return !offer.settings?.staffApproval || offer.reviewedAt !== null;
  }

  private notOpen(status: ClassOfferStatus) {
    switch (status) {
      case 'booked':
        return 'This class is already booked.';
      case 'declined':
        return 'This offer was declined.';
      case 'expired':
        return 'This offer has expired. Ask the tutor for another time.';
      case 'withdrawn':
        return 'This offer was withdrawn.';
      case 'chosen':
        return 'The family is booking this class now.';
      case 'awaiting_staff':
        return 'The academy is still reviewing this offer.';
      default:
        return 'This offer can’t be changed now.';
    }
  }

  private async lockOffer(tx: Tx, orgId: string, offerId: string) {
    await tx.$queryRaw`
      select id from public.tutoring_class_offers
       where org_id = ${orgId}::uuid and id = ${offerId}::uuid for update
    `;
    const [row] = await this.readOffers(tx, { orgId, offerId });
    if (!row) throw new NotFoundException('Offer not found');
    return row;
  }

  private readOffers(
    db: Db,
    filter: {
      orgId: string;
      offerId?: string;
      familyId?: string;
      tutorProfileId?: string;
    },
  ) {
    const where = [
      Prisma.sql`offer.org_id = ${filter.orgId}::uuid`,
      ...(filter.offerId ? [Prisma.sql`offer.id = ${filter.offerId}::uuid`] : []),
      ...(filter.familyId
        ? [Prisma.sql`offer.family_id = ${filter.familyId}::uuid`]
        : []),
      ...(filter.tutorProfileId
        ? [Prisma.sql`offer.tutor_profile_id = ${filter.tutorProfileId}::uuid`]
        : []),
    ];
    return db.$queryRaw<OfferRow[]>`
      select offer.id as "offerId", offer.org_id as "orgId", offer.family_id as "familyId",
             family.display_name as "familyName",
             offer.tutor_profile_id as "tutorProfileId", tutor.display_name as "tutorName",
             offer.subject_id as "subjectId", subject.subject as "subjectName",
             offer.grade_id as "gradeId", grade.label as "gradeLabel",
             offer.first_lesson_at as "firstLessonAt",
             offer.duration_minutes as "durationMinutes",
             offer.recurrence_weekday as "recurrenceWeekday",
             offer.recurrence_local_time as "recurrenceLocalTime",
             offer.recurrence_timezone as "recurrenceTimezone",
             offer.child_name_hint as "childNameHint", offer.note, offer.status,
             offer.settings, offer.created_at as "createdAt",
             offer.expires_at as "expiresAt", offer.reviewed_at as "reviewedAt",
             offer.decline_reason as "declineReason",
             offer.learner_profile_id as "learnerProfileId",
             learner.display_name as "learnerName", offer.hold_id as "holdId",
             (select count(*) from public.booking_occurrence_claims claim
               where claim.org_id = offer.org_id and claim.class_offer_id = offer.id)::int
               as "lessonCount"
        from public.tutoring_class_offers offer
        left join public.families family
          on family.org_id = offer.org_id and family.id = offer.family_id
        left join public.profiles tutor
          on tutor.org_id = offer.org_id and tutor.id = offer.tutor_profile_id
        left join public.org_subject_catalog subject
          on subject.org_id = offer.org_id and subject.id = offer.subject_id
        left join public.profiles learner
          on learner.org_id = offer.org_id and learner.id = offer.learner_profile_id
        left join lateral (
          select coalesce(nullif(btrim(level.grade_label), ''), level.grade_id) as label
            from public.educator_profile_grade_levels level
           where level.org_id = offer.org_id and level.profile_id = offer.tutor_profile_id
             and level.grade_id = offer.grade_id and level.deleted_at is null
           limit 1
        ) grade on true
       where ${Prisma.join(where, ' and ')}
       order by offer.created_at desc, offer.id
       limit ${LIST_LIMIT}
    `;
  }

  private toVM(row: OfferRow): ClassOfferVM {
    return {
      offerId: row.offerId,
      status: row.status,
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      gradeId: row.gradeId,
      gradeLabel: row.gradeLabel ?? row.gradeId,
      tutorName: row.tutorName,
      firstLessonAt: row.firstLessonAt.toISOString(),
      durationMinutes: row.durationMinutes,
      recurrenceWeekday: row.recurrenceWeekday,
      recurrenceLocalTime: row.recurrenceLocalTime,
      recurrenceTimezone: row.recurrenceTimezone,
      lessonCount: row.lessonCount,
      childNameHint: row.childNameHint,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      declineReason: row.declineReason,
      learnerName: row.learnerName,
      holdId: row.holdId,
    };
  }

  private async familyVMs(
    orgId: string,
    familyId: string,
    rows: readonly OfferRow[],
  ): Promise<FamilyClassOfferVM[]> {
    const children = rows.length
      ? await this.readChildren(this.prisma, orgId, familyId, rows)
      : [];
    return rows.map((row) => ({
      ...this.toVM(row),
      familyId: row.familyId,
      canAnswer: row.status === 'awaiting_family',
      children: children.map((child) => ({
        learnerProfileId: child.learnerProfileId,
        displayName: child.displayName,
        gradeLabel: child.gradeLabel,
        unavailable: this.childUnavailable(child, row),
      })),
    }));
  }

  private async tutorVM(orgId: string, tutor: TutorAccount, offerId: string) {
    const [[row], families] = await Promise.all([
      this.readOffers(this.prisma, { orgId, offerId }),
      this.taughtFamilies(this.prisma, orgId, tutor.tutorProfileId),
    ]);
    if (!row) throw new NotFoundException('Offer not found');
    return {
      ...this.toVM(row),
      familyLabel:
        families.find((family) => family.familyId === row.familyId)?.label ??
        'A family you taught',
    };
  }

  private async staffVM(orgId: string, offerId: string) {
    const [row] = await this.readOffers(this.prisma, { orgId, offerId });
    if (!row) throw new NotFoundException('Offer not found');
    return { ...this.toVM(row), familyId: row.familyId, familyName: row.familyName };
  }
}
