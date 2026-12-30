import { LESSON_CHANGE_COPY } from '@iconicedu/shared-types';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LATE_CANCEL_ALLOWANCE_COPY } from '@iconicedu/shared-types';
import type {
  CancelLessonPayload,
  ConfirmFamilyReschedulePayload,
  ConfirmFamilySkipPayload,
  CorrectAttendancePayload,
  FamilyMakeUpVM,
  FamilyMovePreviewVM,
  FamilySkipPreviewVM,
  FamilyUpcomingLessonVM,
  LessonChangeResultVM,
  LessonChangeRole,
  MyLessonVM,
  MyLessonsVM,
  ScheduleMakeUpPayload,
  TutorCancelLessonPayload,
  TutorRescheduleCheckVM,
  TutorOptionKey,
  TutorRescheduleLessonPayload,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  type LedgerActor,
  postLedgerOperation,
  readBalances,
  readLessonReservation,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { recordLessonEvaluationFailure } from '@iconicedu/api/modules/billing/lesson-charge.repository';
import {
  lateCancelShare,
  lessonChargeKey,
} from '@iconicedu/api/modules/billing/lesson-charge-plan';
import { readLessonTutorPay } from '@iconicedu/api/modules/billing/late-cancel-share';
import { addCalendarDays } from '@iconicedu/api/modules/billing/classroom-rate-change';
import {
  listScheduledOccurrences,
  type OccurrenceLister,
  type ScheduledOccurrence,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { LessonChargesService } from '@iconicedu/api/modules/billing/lesson-charges.service';
import {
  paymentOptionOn,
  readPaymentOptionChanges,
} from '@iconicedu/api/modules/billing/payment-option-schedule';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { readMonthlyProgress } from '@iconicedu/api/modules/billing/monthly-offers.reader';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { requireGuardianForFamily } from './booking-access';
import { bookingLockKeys, takeBookingLocks } from './booking-conflict-guard';
import {
  DEFAULT_FAMILY_MOVE_NOTICE_HOURS,
  familyRescheduleCandidates,
  isWithinWeeklyHours,
  tutorMoveRefusal,
} from './family-reschedule-options';
import {
  findClassroomOccurrence,
  findOccupancyConflicts,
  readTutorWeeklyHours,
  localDateOf,
  classmateKey,
  readClassmateContexts,
  readClassroomContext,
  requireLessonSelfService,
  type ClassroomContext,
} from './lesson-change-context';
import { BOOKING_FUNNEL_EVENTS, BookingFunnel } from './booking-funnel';
import {
  cancellationPolicyOf,
  classifyCancellation,
  reservationToRestore,
  resolutionOfCorrection,
  type Interval,
} from './lesson-change-policy';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import {
  readTutorOptionRows,
  requireTutorOption,
  resolveTutorOption,
} from '@iconicedu/api/lib/tutor-options/tutor-options';

type Tx = Prisma.TransactionClient;
type ChangeActor = { kind: 'guardian' | 'staff' | 'tutor'; id: string };

const MY_LESSONS_DAYS = 60;

const REQUEST_SOURCE = 'booking-api';
const MAX_MAKEUP_MINUTES = 6 * 60;

/**
 * TASK-014: staff cancel a lesson, correct its attendance, or schedule a
 * make-up. Each change is recorded with the policy it was judged under and
 * the lesson's billing is evaluated at once (TASK-015): a credit reservation
 * is released or moved, never refunded through Stripe, and a pay-after
 * lesson's draft bill is corrected or adjusted on the next bill.
 *
 * Calendar writes go through the schedules service with the staff member's
 * own session, so the booking conflict guard and reminders apply as they do
 * for any schedule edit. A per-lesson lock keeps two concurrent changes to one
 * lesson in order; one make-up per lesson is enforced by the database.
 */
@Injectable()
export class LessonChangesService {
  private readonly logger = new Logger(LessonChangesService.name);
  /** Test seams. */
  now: () => Date = () => new Date();
  listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(
    private readonly prisma: PrismaService,
    private readonly schedules: SchedulesService,
    private readonly charges: LessonChargesService,
    private readonly funnel: BookingFunnel,
  ) {}

  async listFamilyUpcomingLessons(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
  ): Promise<FamilyUpcomingLessonVM[]> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    if (!['active', 'paused'].includes(context.status)) {
      return [];
    }
    const now = this.now();
    const until = new Date(now.getTime() + 30 * 24 * 60 * 60_000);
    const lessons = await this.listOccurrences(orgId, context.scheduleIds, now, until);
    return lessons
      .filter((lesson) => lesson.startAt > now && lesson.startAt < until)
      .sort((left, right) => left.startAt.getTime() - right.startAt.getTime())
      .map((lesson) => ({
        occurrenceKey: lesson.occurrenceKey.toISOString(),
        startAt: lesson.startAt.toISOString(),
        endAt: lesson.endAt.toISOString(),
      }));
  }

  async listFamilyRescheduleOptions(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
    occurrence: string,
  ) {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const key = parseInstant(occurrence, 'occurrenceKey');
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    requireLessonSelfService(context, 'family');
    if (context.status !== 'active') return [];
    const original = await this.familyLesson(this.prisma, context, key);
    if (!original) throw new NotFoundException('Scheduled lesson not found');
    const move = await this.latestMove(this.prisma, context, key);
    if (!familyCanMove(move, original.startAt)) return [];
    return this.familyRescheduleOptions(this.prisma, context, original, move);
  }

  /** Forgiven late cancellations the family can still rebook (#370). */
  async listFamilyMakeUps(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
  ): Promise<FamilyMakeUpVM[]> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    if (context.status !== 'active' || context.lessonChangeLock.family) return [];
    const today = localDateOf(this.now(), context.timezone);
    const changes = await this.prisma.tutoringLessonChange.findMany({
      where: { orgId, enrollmentId },
      orderBy: { createdAt: 'desc' },
    });
    const madeUp = new Set(
      changes
        .filter((row) => row.kind === 'makeup')
        .map((row) => row.occurrenceKey.getTime()),
    );
    return changes
      .flatMap((row) => {
        const makeUpBy = row.makeUpBy?.toISOString().slice(0, 10);
        if (!makeUpBy || makeUpBy < today || madeUp.has(row.occurrenceKey.getTime()))
          return [];
        return [
          {
            occurrenceKey: row.occurrenceKey.toISOString(),
            startAt: row.scheduledStartAt.toISOString(),
            endAt: row.scheduledEndAt.toISOString(),
            makeUpBy,
          },
        ];
      })
      .sort((left, right) => left.startAt.localeCompare(right.startAt));
  }

  /**
   * The lesson a family may move: one on the calendar, or one they cancelled
   * late under the allowance, until its make-up date passes (#370).
   */
  private async familyLesson(
    db: Pick<Tx, 'tutoringLessonChange'>,
    context: ClassroomContext,
    occurrenceKey: Date,
  ): Promise<(ScheduledOccurrence & { makeUpBy?: string }) | null> {
    const scheduled = await findClassroomOccurrence(
      context,
      occurrenceKey,
      this.listOccurrences,
    );
    if (scheduled) return scheduled;
    const latest = await db.tutoringLessonChange.findFirst({
      where: { orgId: context.orgId, enrollmentId: context.enrollmentId, occurrenceKey },
      orderBy: { createdAt: 'desc' },
    });
    if (!latest?.makeUpBy) return null;
    return {
      scheduleId: latest.scheduleId,
      occurrenceKey,
      startAt: latest.scheduledStartAt,
      endAt: latest.scheduledEndAt,
      makeUpBy: latest.makeUpBy.toISOString().slice(0, 10),
    };
  }

  /**
   * How a family cancellation is judged, with the month's late-cancel
   * allowance (#370). With `lock` the class is locked first, so two lessons
   * cancelled at the same moment cannot both take the last one.
   */
  private async judgeFamilyCancellation(
    db: Tx | PrismaService,
    context: ClassroomContext,
    lesson: { occurrenceKey: Date; startAt: Date },
    now: Date,
    lock: boolean,
  ) {
    const booked = cancellationPolicyOf(context.policySnapshot);
    // The family never agreed to a time their tutor chose, so cancelling it is free.
    const freeAfterTutorMove = isWhereTutorMovedIt(
      await this.latestMove(db, context, lesson.occurrenceKey),
      lesson.startAt,
    );
    // Free until it starts: a cutoff of no hours, so nothing is late or uses the allowance.
    const policy = freeAfterTutorMove
      ? { ...booked, cancellationCutoffHours: 0 }
      : booked;
    const judge = (allowanceUsed?: number) =>
      classifyCancellation({
        cancelledBy: 'family',
        lessonStartAt: lesson.startAt,
        now,
        policy,
        allowanceUsed: allowanceUsed ?? policy.lateCancelAllowancePerMonth,
      });
    const plain = judge();
    if (plain.cancellation !== 'family_late' || !policy.lateCancelAllowancePerMonth)
      return { policy, decision: plain, allowance: null, freeAfterTutorMove };
    const { orgId, enrollmentId } = context;
    if (lock)
      await db.$queryRaw`
        select id from public.tutoring_enrollments
         where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid for no key update
      `;
    const lessonDate = localDateOf(lesson.startAt, context.timezone);
    const month = new Date(`${lessonDate.slice(0, 7)}-01T00:00:00.000Z`);
    const used = await db.tutoringLessonChange.count({
      where: { orgId, enrollmentId, allowanceMonth: month },
    });
    const decision = judge(used);
    if (!decision.covered)
      return { policy, decision, allowance: null, freeAfterTutorMove };
    // A lesson is made up once: cancelling the make-up itself earns no other.
    const madeUp = await db.tutoringLessonChange.findFirst({
      where: {
        orgId,
        enrollmentId,
        occurrenceKey: lesson.occurrenceKey,
        kind: 'makeup',
      },
      select: { id: true },
    });
    return {
      policy,
      decision,
      freeAfterTutorMove,
      allowance: {
        month,
        number: used + 1,
        lessonDate,
        makeUpBy: madeUp
          ? null
          : addCalendarDays(lessonDate, policy.lateCancelMakeUpDays),
      },
    };
  }

  /**
   * The lesson's newest move: at most one by its tutor, then one by the family.
   */
  private latestMove(
    db: Pick<Tx, 'tutoringLessonChange'>,
    context: Pick<ClassroomContext, 'orgId' | 'enrollmentId'>,
    occurrenceKey: Date,
  ): Promise<LessonMove | null> {
    return db.tutoringLessonChange.findFirst({
      where: {
        orgId: context.orgId,
        enrollmentId: context.enrollmentId,
        occurrenceKey,
        kind: 'makeup',
      },
      orderBy: { createdAt: 'desc' },
      select: LESSON_MOVE,
    });
  }

  /**
   * How a family's move is judged (ADR-020). With the tutor's `lateMovesCount`,
   * a late move is treated like a late cancellation: it uses the month's
   * allowance, and is refused once that is used and a late cancellation would be
   * charged. Taking a make-up is never judged; its cancellation already was.
   */
  private async judgeFamilyMove(
    db: Tx | PrismaService,
    context: ClassroomContext,
    lesson: { occurrenceKey: Date; startAt: Date; makeUpBy?: string },
    now: Date,
    lock: boolean,
  ) {
    const policy = cancellationPolicyOf(context.policySnapshot);
    if (!policy.lateMovesCount || lesson.makeUpBy) {
      const { cutoffAt } = classifyCancellation({
        cancelledBy: 'family',
        lessonStartAt: lesson.startAt,
        now,
        policy,
      });
      return { allowed: true, judged: null, cutoffAt };
    }
    const judged = await this.judgeFamilyCancellation(db, context, lesson, now, lock);
    const { decision, allowance } = judged;
    return {
      allowed: !decision.billable,
      // The move is the make-up, so it earns no other.
      judged: allowance
        ? { ...judged, allowance: { ...allowance, makeUpBy: null } }
        : null,
      cutoffAt: decision.cutoffAt,
    };
  }

  /** What moving a lesson means for the family, before they pick a time (ADR-020). */
  async previewFamilyMove(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
    occurrence: string,
  ): Promise<FamilyMovePreviewVM> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const key = parseInstant(occurrence, 'occurrenceKey');
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    requireLessonSelfService(context, 'family');
    if (context.status !== 'active')
      throw new NotFoundException('Recurring classroom booking not found');
    const lesson = await this.familyLesson(this.prisma, context, key);
    if (!lesson) throw new NotFoundException('Scheduled lesson not found');
    const move = await this.judgeFamilyMove(
      this.prisma,
      context,
      lesson,
      this.now(),
      false,
    );
    return {
      allowed: move.allowed,
      usesAllowance: !!move.judged,
      cutoffAt: move.cutoffAt.toISOString(),
    };
  }

  /** Whether the family would be charged if they cancelled this lesson now, for staff to see. */
  async previewFamilyCancellation(
    orgId: string,
    enrollmentId: string,
    lesson: { occurrenceKey: Date; startAt: Date },
  ) {
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    const { decision } = await this.judgeFamilyCancellation(
      this.prisma,
      context,
      lesson,
      this.now(),
      false,
    );
    return { billable: decision.billable, coveredByAllowance: decision.covered };
  }

  /** The allowance fields of a forgiven cancellation, with the tutor's share. */
  private async allowanceRecord(
    tx: Tx,
    context: ClassroomContext,
    lesson: { occurrenceKey: Date; startAt: Date; endAt: Date },
    now: Date,
    judged: Awaited<ReturnType<LessonChangesService['judgeFamilyCancellation']>>,
  ) {
    const { allowance, policy } = judged;
    if (!allowance) return {};
    const pay = await readLessonTutorPay(tx, {
      orgId: context.orgId,
      enrollmentId: context.enrollmentId,
      lesson,
      billingDate: allowance.lessonDate,
      now,
    });
    // A lesson can be forgiven more than once (moved late, then cancelled late):
    // the shares together never exceed the lesson's pay.
    const earlier = await tx.tutoringLessonChange.aggregate({
      where: {
        orgId: context.orgId,
        enrollmentId: context.enrollmentId,
        occurrenceKey: lesson.occurrenceKey,
        tutorShareProfileId: pay.tutorProfileId,
      },
      _sum: { tutorShareMinor: true, tutorShareLocalMinor: true },
    });
    const unpaid = Math.max(
      0,
      pay.tutorPayMinor - Number(earlier._sum.tutorShareMinor ?? 0),
    );
    // A tutor paid in another currency (ADR-026) also keeps the share in that
    // currency, capped the same way, so their earnings never convert back.
    const local = pay.local
      ? {
          tutorSharePayCurrency: pay.local.payCurrency,
          tutorShareLocalMinor: BigInt(
            Math.min(
              Math.max(
                0,
                pay.local.tutorPayMinor - Number(earlier._sum.tutorShareLocalMinor ?? 0),
              ),
              lateCancelShare(pay.local.tutorPayMinor, policy.lateCancelTutorShareBps),
            ),
          ),
        }
      : {};
    return {
      allowanceMonth: allowance.month,
      allowanceNumber: allowance.number,
      makeUpBy: allowance.makeUpBy
        ? new Date(`${allowance.makeUpBy}T00:00:00.000Z`)
        : null,
      tutorShareProfileId: pay.tutorProfileId,
      tutorShareMinor: BigInt(
        Math.min(
          unpaid,
          lateCancelShare(pay.tutorPayMinor, policy.lateCancelTutorShareBps),
        ),
      ),
      tutorShareCurrency: pay.currency,
      ...local,
      tutorShareOn: new Date(`${localDateOf(now, context.timezone)}T00:00:00.000Z`),
    };
  }

  private async familyRescheduleOptions(
    db: Tx,
    context: ClassroomContext,
    original: ScheduledOccurrence & { makeUpBy?: string },
    /** The tutor's move the family is answering, if any. */
    tutorMove?: LessonMove | null,
  ) {
    const { orgId } = context;
    const hours = await this.tutorWeeklyHours(db, context);
    if (!hours) return [];
    const candidates = familyRescheduleCandidates({
      original,
      now: this.now(),
      noticeHours: moveNoticeHours(context),
      timezone: hours.timezone,
      availability: hours.availability,
      ...(original.makeUpBy
        ? { makeUp: { by: original.makeUpBy, timezone: context.timezone } }
        : {}),
      // Free on the calendar now, but the tutor moved the lesson because they can't teach then.
    }).filter(
      (candidate) =>
        !tutorMove ||
        Date.parse(candidate.startAt) >= tutorMove.scheduledEndAt.getTime() ||
        Date.parse(candidate.endAt) <= tutorMove.scheduledStartAt.getTime(),
    );
    const conflicts = new Set(
      await findOccupancyConflicts(db, {
        orgId,
        tutorProfileId: context.tutorProfileId,
        learnerProfileId: context.learnerProfileId,
        classroomScheduleIds: [],
        ...(tutorMove ? { moving: original } : {}),
        proposed: candidates,
      }),
    );
    return candidates.filter((candidate) => !conflicts.has(candidate));
  }

  /** The tutor's published weekly hours; null when they have none to book. */
  private tutorWeeklyHours(db: Pick<Tx, '$queryRaw'>, context: ClassroomContext) {
    return readTutorWeeklyHours(db, context);
  }

  /**
   * A time the tutor picked for one lesson. Their weekly hours don't limit it;
   * notice, the move window and anything already booked, held, away or closed do.
   */
  private async checkTutorMove(
    db: Tx,
    context: ClassroomContext,
    original: ScheduledOccurrence,
    startAt: Date,
  ): Promise<TutorRescheduleCheckVM> {
    const duration = original.endAt.getTime() - original.startAt.getTime();
    const endAt = new Date(startAt.getTime() + duration);
    const proposed = { startAt: startAt.toISOString(), endAt: endAt.toISOString() };
    const hours = await this.tutorWeeklyHours(db, context);
    const outsideAvailability =
      !hours ||
      !isWithinWeeklyHours({ startAt, endAt }, hours.timezone, hours.availability);
    const refusal = tutorMoveRefusal({
      original,
      startAt,
      now: this.now(),
      noticeHours: moveNoticeHours(context),
    });
    if (refusal) return { ...proposed, refusal, outsideAvailability };
    const conflicts = await findOccupancyConflicts(db, {
      orgId: context.orgId,
      tutorProfileId: context.tutorProfileId,
      learnerProfileId: context.learnerProfileId,
      classroomScheduleIds: [],
      moving: original,
      proposed: [proposed],
    });
    return {
      ...proposed,
      refusal: conflicts.length ? TUTOR_MOVE_BUSY : null,
      outsideAvailability,
    };
  }

  async confirmFamilyReschedule(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
    input: ConfirmFamilyReschedulePayload,
  ): Promise<LessonChangeResultVM> {
    const key = parseInstant(input.occurrenceKey, 'occurrenceKey');
    const requestedStart = parseInstant(input.startAt, 'startAt');
    const reason = 'Lesson rescheduled by the family';
    const { row, context, recorded } = await this.prisma.$transaction(async (tx) => {
      await lockLesson(tx, orgId, enrollmentId, key);
      const actor = await requireGuardianForFamily(tx, { authUserId, orgId, familyId });
      const context = await readClassroomContext(tx, orgId, enrollmentId, familyId);
      const replay = await tx.tutoringLessonChange.findUnique({
        where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
      });
      if (replay) {
        if (
          replay.actorAccountId !== actor ||
          replay.kind !== 'makeup' ||
          replay.enrollmentId !== enrollmentId ||
          replay.reason !== reason ||
          replay.occurrenceKey.getTime() !== key.getTime() ||
          replay.replacementStartAt?.getTime() !== requestedStart.getTime()
        ) {
          throw new ConflictException('That operation key belongs to another change');
        }
        return { row: replay, context, recorded: null };
      }
      requireLessonSelfService(context, 'family');
      if (context.status !== 'active') {
        throw new NotFoundException('Recurring classroom booking not found');
      }
      const earlier = await this.latestMove(tx, context, key);
      if (earlier && earlier.movedBy !== 'tutor')
        throw new ConflictException('This lesson already has a make-up');
      // Judged before the booking locks, so the class is locked first as everywhere else.
      const now = this.now();
      const original = await this.familyLesson(tx, context, key);
      if (!original) throw new NotFoundException('Scheduled lesson not found');
      if (!familyCanMove(earlier, original.startAt))
        throw new ConflictException('This lesson already has a make-up');
      const move = await this.judgeFamilyMove(tx, context, original, now, true);
      if (!move.allowed)
        throw new ConflictException(LATE_CANCEL_ALLOWANCE_COPY.moveRefused);
      if (!!move.judged !== (input.expectedUsesAllowance ?? false))
        throw new ConflictException('The terms for moving changed. Review them again.');
      await takeBookingLocks(
        tx,
        bookingLockKeys(orgId, {
          tutorProfileIds: [context.tutorProfileId],
          learnerProfileIds: [context.learnerProfileId],
        }),
      );
      const options = await this.familyRescheduleOptions(tx, context, original, earlier);
      const replacement = options.find(
        (option) => Date.parse(option.startAt) === requestedStart.getTime(),
      );
      if (!replacement)
        throw new ConflictException('This replacement time is no longer available');
      await this.moveOnCalendar(tx, context, original, key, replacement, reason, now);
      let reservedAgainMinor = 0;
      if (original.makeUpBy) {
        // The lesson was off the calendar: put it back at its new time, on the same credit.
        await tx.$executeRaw`
          delete from public.class_schedule_recurrence_exceptions exception
          using public.class_schedule_recurrence recurrence
          where exception.recurrence_id = recurrence.id
            and exception.org_id = ${orgId}::uuid
            and recurrence.org_id = exception.org_id
            and recurrence.schedule_id = ${original.scheduleId}::uuid
            and exception.occurrence_key = ${key}
        `;
        reservedAgainMinor = await this.restoreReservation(tx, context, {
          occurrenceKey: key,
          billingDate: localDateOf(requestedStart, context.timezone),
          actor: { kind: 'guardian', id: actor },
          operationKey: input.operationKey,
        });
      }
      const row = await tx.tutoringLessonChange.create({
        data: {
          orgId,
          enrollmentId,
          scheduleId: original.scheduleId,
          occurrenceKey: key,
          kind: 'makeup',
          movedBy: 'family',
          policySnapshot: { ...cancellationPolicyOf(context.policySnapshot) },
          scheduledStartAt: original.startAt,
          scheduledEndAt: original.endAt,
          replacementStartAt: requestedStart,
          replacementEndAt: new Date(replacement.endAt),
          reservedAgainMinor: BigInt(reservedAgainMinor),
          reason,
          actorAccountId: actor,
          operationKey: input.operationKey,
          ...(move.judged
            ? await this.allowanceRecord(tx, context, original, now, move.judged)
            : {}),
        },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'guardian', id: actor },
        'lesson_makeup_scheduled',
        row.id,
        reason,
        {
          enrollmentId,
          occurrenceKey: key.toISOString(),
          ...allowanceAudit(row),
          replacementStartAt: replacement.startAt,
          replacementEndAt: replacement.endAt,
          reservedAgainMinor,
        },
      );
      await this.markForBilling(tx, orgId, enrollmentId, original.scheduleId, key);
      return { row, context, recorded: { makeUp: !!original.makeUpBy } };
    });
    if (recorded)
      this.funnel.forUser(authUserId, BOOKING_FUNNEL_EVENTS.lessonMoved, {
        orgId,
        enrollmentId,
        by: 'family',
        makeUp: recorded.makeUp,
        usedAllowance: !!row.allowanceNumber,
      });
    const billingStatus = await this.evaluate(orgId, enrollmentId, row.scheduleId, key);
    return { ...(await this.result(row, context)), billingStatus };
  }

  async previewSkip(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
    occurrence: string,
  ): Promise<FamilySkipPreviewVM> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const key = parseInstant(occurrence, 'occurrenceKey');
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    requireLessonSelfService(context, 'family');
    if (!['active', 'paused'].includes(context.status)) {
      throw new NotFoundException('Recurring classroom booking not found');
    }
    const lesson = await findClassroomOccurrence(context, key, this.listOccurrences);
    if (!lesson) throw new NotFoundException('Scheduled lesson not found');
    const reservation = context.billingAccountId
      ? await readLessonReservation(this.prisma, {
          orgId,
          billingAccountId: context.billingAccountId,
          enrollmentId,
          occurrenceKey: key,
        })
      : null;
    const now = this.now();
    if (lesson.startAt.getTime() <= now.getTime())
      throw new ConflictException('This lesson has already started');
    const { decision, allowance, freeAfterTutorMove } =
      await this.judgeFamilyCancellation(this.prisma, context, lesson, now, false);
    const reservedMinor = reservation
      ? reservation.paidMinor + reservation.promoMinor
      : 0;
    const monthlyOffer = decision.covered
      ? undefined
      : await this.monthlyOfferAtRisk(orgId, context, lesson.startAt, now).catch(
          (error: unknown) => {
            // The saving warning is a nudge; never block the cancel preview on it.
            this.logger.warn(`Monthly offer check failed: ${String(error)}`);
            return undefined;
          },
        );
    return {
      ...(monthlyOffer ? { monthlyOffer } : {}),
      cancellation: decision.cancellation,
      billable: decision.billable,
      coveredByAllowance: decision.covered,
      makeUpBy: allowance?.makeUpBy ?? null,
      estimatedCreditReturnMinor: decision.billable ? 0 : reservedMinor,
      cutoffAt: decision.cutoffAt.toISOString(),
      currency: context.currency,
      ...(freeAfterTutorMove ? { freeAfterTutorMove } : {}),
    };
  }

  /** ADR-024: the monthly saving this cancellation would cost, for this month's lessons. */
  private async monthlyOfferAtRisk(
    orgId: string,
    context: { learnerProfileId: string; timezone: string },
    startAt: Date,
    now: Date,
  ) {
    const today = localDateOf(now, context.timezone);
    if (localDateOf(startAt, context.timezone).slice(0, 7) !== today.slice(0, 7))
      return undefined;
    const progress = (
      await readMonthlyProgress(this.prisma, {
        orgId,
        learnerProfileIds: [context.learnerProfileId],
        today,
        now,
      })
    ).get(context.learnerProfileId);
    if (!progress || progress.expected < progress.minCount) return undefined;
    if (progress.expected - 1 >= progress.minCount) return undefined;
    return {
      label: progress.label,
      basisPoints: progress.basisPoints,
      minCount: progress.minCount,
      expectedAfter: progress.expected - 1,
    };
  }

  async confirmSkip(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
    input: ConfirmFamilySkipPayload,
  ): Promise<LessonChangeResultVM> {
    const key = parseInstant(input.occurrenceKey, 'occurrenceKey');
    const reason = input.reason?.trim() || 'Lesson skipped by the family';
    const { row, context, recorded } = await this.prisma.$transaction(async (tx) => {
      await lockLesson(tx, orgId, enrollmentId, key);
      const actor = await requireGuardianForFamily(tx, { authUserId, orgId, familyId });
      const context = await readClassroomContext(tx, orgId, enrollmentId, familyId);
      const replay = await tx.tutoringLessonChange.findUnique({
        where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
      });
      if (replay) {
        if (
          replay.actorAccountId !== actor ||
          replay.kind !== 'cancellation' ||
          replay.enrollmentId !== enrollmentId ||
          replay.occurrenceKey.getTime() !== key.getTime()
        )
          throw new ConflictException('That operation key belongs to another change');
        return { row: replay, context, recorded: null };
      }
      requireLessonSelfService(context, 'family');
      if (!['active', 'paused'].includes(context.status)) {
        throw new NotFoundException('Recurring classroom booking not found');
      }
      const lesson = await findClassroomOccurrence(context, key, this.listOccurrences);
      if (!lesson) throw new NotFoundException('Scheduled lesson not found');
      const now = this.now();
      if (lesson.startAt.getTime() <= now.getTime())
        throw new ConflictException('This lesson has already started');
      const judged = await this.judgeFamilyCancellation(tx, context, lesson, now, true);
      const { policy, decision } = judged;
      if (decision.billable !== input.expectedBillable) {
        throw new ConflictException('The cancellation terms changed. Review them again.');
      }
      // Not charged either way, but the family did not agree to use the allowance.
      if (
        input.expectedUsesAllowance !== undefined &&
        input.expectedUsesAllowance !== decision.covered
      )
        throw new ConflictException('The cancellation terms changed. Review them again.');
      await this.skipOnCalendar(tx, context, lesson, reason);
      const row = await tx.tutoringLessonChange.create({
        data: {
          orgId,
          enrollmentId,
          occurrenceKey: key,
          scheduleId: lesson.scheduleId,
          kind: 'cancellation',
          cancellation: decision.cancellation,
          policySnapshot: {
            ...policy,
            cutoffAt: decision.cutoffAt.toISOString(),
            cancelledAt: now.toISOString(),
            cancelledBy: 'family',
            ...(judged.freeAfterTutorMove ? { freeAfterTutorMove: true } : {}),
          },
          scheduledStartAt: lesson.startAt,
          scheduledEndAt: lesson.endAt,
          reason,
          actorAccountId: actor,
          operationKey: input.operationKey,
          ...(await this.allowanceRecord(tx, context, lesson, now, judged)),
        },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'guardian', id: actor },
        'lesson_cancelled',
        row.id,
        reason,
        {
          enrollmentId,
          occurrenceKey: key.toISOString(),
          cancellation: decision.cancellation,
          billable: decision.billable,
          ...allowanceAudit(row),
          cutoffAt: decision.cutoffAt.toISOString(),
        },
      );
      await this.markForBilling(tx, orgId, enrollmentId, lesson.scheduleId, key);
      return { row, context, recorded: decision };
    });
    if (recorded)
      this.funnel.forUser(authUserId, BOOKING_FUNNEL_EVENTS.lessonCancelled, {
        orgId,
        enrollmentId,
        by: 'family',
        ...cancellationMetrics(recorded),
      });
    const billingStatus = await this.evaluate(orgId, enrollmentId, row.scheduleId, key);
    const result = await this.result(row, context);
    const charge =
      billingStatus === 'not_billable' && !result.billable
        ? await this.prisma.lessonCharge.findFirst({
            where: { orgId, enrollmentId, occurrenceKey: key },
            orderBy: { version: 'desc' },
          })
        : null;
    let creditReturnedMinor = 0;
    if (charge?.outcome === 'not_billable' && charge.billingFamilyId === familyId) {
      const posting = await this.prisma.billingLedgerPosting.findUnique({
        where: {
          orgId_operationKey: {
            orgId,
            operationKey: lessonChargeKey(enrollmentId, key, charge.version, 'release'),
          },
        },
        select: { id: true },
      });
      if (posting) {
        const released = await this.prisma.billingLedgerLine.aggregate({
          where: {
            orgId,
            postingId: posting.id,
            bucket: { in: ['paid_available', 'promo_available'] },
          },
          _sum: { amount: true },
        });
        creditReturnedMinor = Number(released._sum.amount ?? 0);
      }
    }
    return { ...result, billingStatus, creditReturnedMinor };
  }

  async cancel(
    authUserId: string,
    accessToken: string,
    orgId: string,
    enrollmentId: string,
    input: CancelLessonPayload,
  ): Promise<LessonChangeResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const occurrenceKey = parseInstant(input.occurrenceKey, 'occurrenceKey');
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    const replay = await this.existing(orgId, enrollmentId, input.operationKey);
    if (replay) {
      // A retry finishes the calendar step if the first attempt stopped after recording.
      await this.cancelOnCalendar(
        accessToken,
        context,
        replay.scheduleId,
        occurrenceKey,
        input.reason,
      );
      return this.result(replay, context);
    }
    const occurrence = await findClassroomOccurrence(
      context,
      occurrenceKey,
      this.listOccurrences,
    );
    if (!occurrence)
      throw new NotFoundException(
        'That lesson is not on the calendar or is already cancelled.',
      );
    if (input.cancelledBy === 'family' && context.shared)
      throw new BadRequestException(LESSON_CHANGE_COPY.staffGroupFamilyCancel);
    const now = this.now();
    // Off the calendar for everyone, so every student's booking records it (ADR-042 §4).
    const classmates = await readClassmateContexts(this.prisma, context);
    const { change, decision } = await this.prisma.$transaction(
      async (tx) => {
        await lockLessons(tx, [context, ...classmates], occurrenceKey);
        const policy = cancellationPolicyOf(context.policySnapshot);
        const judged =
          input.cancelledBy === 'family'
            ? await this.judgeFamilyCancellation(tx, context, occurrence, now, true)
            : {
                policy,
                decision: classifyCancellation({
                  cancelledBy: 'tutor',
                  lessonStartAt: occurrence.startAt,
                  now,
                  policy,
                }),
                allowance: null,
                freeAfterTutorMove: false,
              };
        const { decision } = judged;
        if (
          input.expectedBillable !== undefined &&
          input.expectedBillable !== decision.billable
        )
          throw new ConflictException(
            'Whether the family is charged has changed. Check it and cancel again.',
          );
        const record = (booking: ClassroomContext, operationKey: string) =>
          this.recordStaffCancellation(tx, booking, occurrence, {
            ...input,
            operationKey,
            staffId,
            now,
            judged,
          });
        const row = await record(context, input.operationKey);
        for (const classmate of classmates)
          await record(classmate, classmateKey(input.operationKey, classmate));
        // The calendar is updated while the lesson is locked; a refused write undoes the record.
        await this.cancelOnCalendar(
          accessToken,
          context,
          occurrence.scheduleId,
          occurrenceKey,
          input.reason,
        );
        await this.announceCancellation(tx, context, occurrence);
        return { change: row, decision };
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    this.funnel.forUser(authUserId, BOOKING_FUNNEL_EVENTS.lessonCancelled, {
      orgId,
      enrollmentId,
      by: 'staff',
      ...cancellationMetrics(decision),
    });
    const billingStatus = await this.evaluate(
      orgId,
      enrollmentId,
      change.scheduleId,
      occurrenceKey,
    );
    for (const classmate of classmates)
      await this.evaluate(
        orgId,
        classmate.enrollmentId,
        change.scheduleId,
        occurrenceKey,
      );
    return { ...(await this.result(change, context)), billingStatus };
  }

  /** Records a staff cancellation on one student's booking, for billing to settle. */
  private async recordStaffCancellation(
    tx: Tx,
    context: ClassroomContext,
    occurrence: ScheduledOccurrence,
    input: CancelLessonPayload & {
      staffId: string;
      now: Date;
      judged: Awaited<ReturnType<LessonChangesService['judgeFamilyCancellation']>>;
    },
  ) {
    const { orgId, enrollmentId } = context;
    const { staffId, now, judged } = input;
    const { decision } = judged;
    const { occurrenceKey } = occurrence;
    const row = await tx.tutoringLessonChange.create({
      data: {
        orgId,
        enrollmentId,
        scheduleId: occurrence.scheduleId,
        occurrenceKey,
        kind: 'cancellation',
        cancellation: decision.cancellation,
        policySnapshot: {
          ...judged.policy,
          cutoffAt: decision.cutoffAt.toISOString(),
          cancelledAt: now.toISOString(),
          cancelledBy: input.cancelledBy,
          ...(judged.freeAfterTutorMove ? { freeAfterTutorMove: true } : {}),
        },
        scheduledStartAt: occurrence.startAt,
        scheduledEndAt: occurrence.endAt,
        reason: input.reason.trim(),
        actorAccountId: staffId,
        operationKey: input.operationKey,
        ...(await this.allowanceRecord(tx, context, occurrence, now, judged)),
      },
    });
    await this.audit(
      tx,
      orgId,
      { kind: 'staff', id: staffId },
      'lesson_cancelled',
      row.id,
      input.reason,
      {
        enrollmentId,
        occurrenceKey: occurrenceKey.toISOString(),
        cancellation: decision.cancellation,
        billable: decision.billable,
        ...allowanceAudit(row),
        cutoffAt: decision.cutoffAt.toISOString(),
      },
    );
    await this.markForBilling(
      tx,
      orgId,
      enrollmentId,
      occurrence.scheduleId,
      occurrenceKey,
    );
    return row;
  }

  async correctAttendance(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: CorrectAttendancePayload,
  ): Promise<LessonChangeResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    return this.decideAttendance(staffId, orgId, enrollmentId, input);
  }

  /** `correctAttendance` for a caller that already checked this person may decide it. */
  async decideAttendance(
    staffId: string,
    orgId: string,
    enrollmentId: string,
    input: CorrectAttendancePayload,
    scheduleId?: string,
  ): Promise<LessonChangeResultVM> {
    const occurrenceKey = parseInstant(input.occurrenceKey, 'occurrenceKey');
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    const decision = resolutionOfCorrection(input.correction);
    let verifiedMinutes = input.verifiedMinutes;
    if (decision === 'delivered' && verifiedMinutes === undefined) {
      const occurrence = await findClassroomOccurrence(
        context,
        occurrenceKey,
        this.listOccurrences,
      );
      if (!occurrence)
        throw new BadRequestException(
          'Give the minutes taught for a lesson not on the calendar.',
        );
      verifiedMinutes = Math.round(
        (occurrence.endAt.getTime() - occurrence.startAt.getTime()) / 60_000,
      );
    }
    // Recorded as a staff resolution, which outranks participant answers (plan §1.2).
    const resolved = await this.charges.recordResolution(staffId, orgId, {
      enrollmentId,
      occurrenceKey,
      decision,
      verifiedMinutes,
      reason: input.reason,
      scheduleId,
    });
    return {
      changeId: resolved.resolutionId,
      enrollmentId,
      occurrenceKey: occurrenceKey.toISOString(),
      kind: 'attendance',
      cancellation: null,
      billable:
        decision === 'delivered' ||
        (decision === 'student_absent' &&
          cancellationPolicyOf(context.policySnapshot).noShowBillable),
      cutoffAt: null,
      replacementStartAt: null,
      reservedAgainMinor: 0,
      billingStatus: `applies at ${resolved.appliesAt}`,
    };
  }

  async scheduleMakeUp(
    authUserId: string,
    accessToken: string,
    orgId: string,
    enrollmentId: string,
    input: ScheduleMakeUpPayload,
  ): Promise<LessonChangeResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const occurrenceKey = parseInstant(input.occurrenceKey, 'occurrenceKey');
    const startAt = parseInstant(input.startAt, 'startAt');
    const endAt = parseInstant(input.endAt, 'endAt');
    const minutes = (endAt.getTime() - startAt.getTime()) / 60_000;
    if (minutes <= 0 || minutes > MAX_MAKEUP_MINUTES)
      throw new BadRequestException(
        'The make-up must end after it starts, within six hours.',
      );
    if (startAt.getTime() < this.now().getTime())
      throw new BadRequestException('A make-up must be in the future.');
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    const replay = await this.existing(orgId, enrollmentId, input.operationKey);
    if (replay) return this.result(replay, context);

    // The original lesson: on the calendar, or cancelled with its times recorded.
    const original = await this.originalLesson(context, occurrenceKey);
    const classmates = await readClassmateContexts(this.prisma, context);
    const bookings = [context, ...classmates];
    const conflicts: Interval[] = [];
    for (const booking of bookings)
      conflicts.push(
        ...(await findOccupancyConflicts(this.prisma, {
          orgId,
          tutorProfileId: context.tutorProfileId,
          learnerProfileId: booking.learnerProfileId,
          classroomScheduleIds: context.scheduleIds,
          proposed: [{ startAt: startAt.toISOString(), endAt: endAt.toISOString() }],
        })),
      );
    if (conflicts.length)
      throw new ConflictException({
        code: 'booking_conflict',
        message: classmates.length
          ? 'The tutor or a student in the class is busy then. Choose another time.'
          : 'The tutor or learner is busy then. Choose another time.',
        conflicts,
      });

    const change = await this.prisma.$transaction(
      async (tx) => {
        await lockLessons(tx, bookings, occurrenceKey);
        const made = await tx.tutoringLessonChange.findFirst({
          where: {
            orgId,
            enrollmentId: { in: bookings.map((booking) => booking.enrollmentId) },
            occurrenceKey,
            kind: 'makeup',
          },
          select: { id: true },
        });
        if (made)
          throw new ConflictException({
            code: 'makeup_exists',
            message: 'This lesson already has a make-up.',
          });
        const record = async (booking: ClassroomContext, operationKey: string) => {
          const reservedAgainMinor = await this.restoreReservation(tx, booking, {
            occurrenceKey,
            billingDate: localDateOf(startAt, booking.timezone),
            actor: { kind: 'staff', id: staffId },
            operationKey,
          });
          const row = await tx.tutoringLessonChange.create({
            data: {
              orgId,
              enrollmentId: booking.enrollmentId,
              scheduleId: original.scheduleId,
              occurrenceKey,
              kind: 'makeup',
              movedBy: 'staff',
              policySnapshot: cancellationPolicyOf(
                booking.policySnapshot,
              ) as unknown as Prisma.InputJsonValue,
              scheduledStartAt: original.startAt,
              scheduledEndAt: original.endAt,
              replacementStartAt: startAt,
              replacementEndAt: endAt,
              reservedAgainMinor: BigInt(reservedAgainMinor),
              reason: input.reason.trim(),
              actorAccountId: staffId,
              operationKey,
            },
          });
          await this.audit(
            tx,
            orgId,
            { kind: 'staff', id: staffId },
            'lesson_makeup_scheduled',
            row.id,
            input.reason,
            {
              enrollmentId: booking.enrollmentId,
              occurrenceKey: occurrenceKey.toISOString(),
              replacementStartAt: startAt.toISOString(),
              replacementEndAt: endAt.toISOString(),
              reservedAgainMinor,
            },
          );
          await this.markForBilling(
            tx,
            orgId,
            booking.enrollmentId,
            original.scheduleId,
            occurrenceKey,
          );
          return row;
        };
        const row = await record(context, input.operationKey);
        for (const classmate of classmates)
          await record(classmate, classmateKey(input.operationKey, classmate));
        // The make-up moves the original lesson, so it keeps the lesson's key,
        // completion rows and credit reservation: it is charged once.
        await this.schedules.rescheduleScheduleSession(accessToken, {
          orgId,
          scheduleId: original.scheduleId,
          occurrenceKey: occurrenceKey.toISOString(),
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          timezone: null,
          reason: input.reason.trim(),
          suppressNotifications: false,
          scope: 'occurrence',
          byWeekday: null,
          confirmDropFutureOverrides: false,
        });
        return row;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    this.funnel.forUser(authUserId, BOOKING_FUNNEL_EVENTS.lessonMoved, {
      orgId,
      enrollmentId,
      by: 'staff',
      makeUp: original.cancelled,
      usedAllowance: false,
    });
    const billingStatus = await this.evaluate(
      orgId,
      enrollmentId,
      change.scheduleId,
      occurrenceKey,
    );
    for (const classmate of classmates)
      await this.evaluate(
        orgId,
        classmate.enrollmentId,
        change.scheduleId,
        occurrenceKey,
      );
    return { ...(await this.result(change, context)), billingStatus };
  }

  /**
   * The upcoming lessons the signed-in person may change, across their booked
   * classrooms: as a guardian with billing permission in the paying family, or
   * as the classroom's tutor. The classroom's Sessions tab changes them; Home and
   * the calendar link there (ADR-041).
   */
  async listMyLessons(authUserId: string, orgId: string): Promise<MyLessonsVM> {
    const now = this.now();
    const until = new Date(now.getTime() + MY_LESSONS_DAYS * 24 * 60 * 60_000);
    const rows = await this.prisma.$queryRaw<
      Array<{
        enrollmentId: string;
        familyId: string;
        role: LessonChangeRole;
        status: string;
        subject: string | null;
        classroomChannelId: string | null;
        learnerName: string | null;
        tutorName: string | null;
        tutorProfileId: string;
        subjectId: string | null;
      }>
    >`
      with me as (
        select account.id from public.accounts account
         where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
           and account.status = 'active' and account.deleted_at is null
      ),
      my_families as (
        select link.family_id from public.family_links link
          join me on me.id = link.guardian_account_id
          join public.families family on family.org_id = link.org_id
           and family.id = link.family_id and family.deleted_at is null
         where link.org_id = ${orgId}::uuid and link.deleted_at is null
           and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
           and link.child_account_id <> link.guardian_account_id
           and exists (
             select 1 from public.profiles guardian_profile
              where guardian_profile.org_id = link.org_id
                and guardian_profile.account_id = link.guardian_account_id
                and guardian_profile.kind = 'guardian' and guardian_profile.deleted_at is null
           )
      ),
      my_tutor_profiles as (
        select profile.id from public.profiles profile
          join me on me.id = profile.account_id
         where profile.org_id = ${orgId}::uuid and profile.kind = 'educator'
           and profile.deleted_at is null
      )
      select enrollment.id as "enrollmentId", enrollment.billing_family_id as "familyId",
             case when enrollment.tutor_profile_id in (select id from my_tutor_profiles)
                  then 'tutor' else 'family' end as role,
             enrollment.status, space.subject,
             (select link.channel_id from public.learning_space_channels link
               where link.org_id = enrollment.org_id
                 and link.learning_space_id = enrollment.classroom_id
                 and link.deleted_at is null
               order by link.is_primary desc, link.created_at
               limit 1) as "classroomChannelId",
             learner.display_name as "learnerName", tutor.display_name as "tutorName",
             enrollment.tutor_profile_id as "tutorProfileId",
             enrollment.subject_id as "subjectId"
        from public.tutoring_enrollments enrollment
        left join public.learning_spaces space
          on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
        left join public.profiles learner
          on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
        left join public.profiles tutor
          on tutor.org_id = enrollment.org_id and tutor.id = enrollment.tutor_profile_id
       where enrollment.org_id = ${orgId}::uuid
         and enrollment.classroom_id is not null
         and enrollment.status in ('active', 'paused')
         and (enrollment.billing_family_id in (select family_id from my_families)
              or enrollment.tutor_profile_id in (select id from my_tutor_profiles))
    `;
    // What the academy lets each tutor do themselves (ADR-032); families aren't affected.
    const optionRows = rows.some((row) => row.role === 'tutor')
      ? await readTutorOptionRows(this.prisma, orgId)
      : [];
    const tutorMay = (row: (typeof rows)[number], option: TutorOptionKey) =>
      resolveTutorOption(
        optionRows,
        option,
        { tutorProfileId: row.tutorProfileId, subjectId: row.subjectId },
        now,
      ).enabled;
    const lessons = (
      await Promise.all(
        rows.map(async (row) => {
          const context = await readClassroomContext(
            this.prisma,
            orgId,
            row.enrollmentId,
          );
          const own = !context.lessonChangeLock[row.role];
          const mayMove = own && (row.role === 'family' || tutorMay(row, 'move_lessons'));
          const mayCancel =
            own && (row.role === 'family' || tutorMay(row, 'cancel_lessons'));
          const [occurrences, moves] = await Promise.all([
            this.listOccurrences(orgId, context.scheduleIds, now, until),
            this.prisma.tutoringLessonChange.findMany({
              where: { orgId, enrollmentId: row.enrollmentId, kind: 'makeup' },
              // Oldest first, so the map below keeps each lesson's newest move.
              orderBy: { createdAt: 'asc' },
              select: { ...LESSON_MOVE, occurrenceKey: true },
            }),
          ]);
          const moved = new Map(
            moves.map((move) => [move.occurrenceKey.getTime(), move]),
          );
          return occurrences
            .filter((lesson) => lesson.startAt > now && lesson.startAt < until)
            .map((lesson): MyLessonVM => {
              const move = moved.get(lesson.occurrenceKey.getTime()) ?? null;
              return {
                role: row.role,
                enrollmentId: row.enrollmentId,
                familyId: row.familyId,
                classroomId: context.classroomId,
                classroomChannelId: row.classroomChannelId,
                classroomTitle: context.classroomTitle,
                learnerName: row.learnerName,
                tutorName: row.tutorName,
                subject: row.subject,
                scheduleId: lesson.scheduleId,
                occurrenceKey: lesson.occurrenceKey.toISOString(),
                startAt: lesson.startAt.toISOString(),
                endAt: lesson.endAt.toISOString(),
                moved:
                  !!move || lesson.startAt.getTime() !== lesson.occurrenceKey.getTime(),
                canReschedule:
                  row.status === 'active' &&
                  mayMove &&
                  (row.role === 'family' ? familyCanMove(move, lesson.startAt) : !move),
                canCancel: mayCancel,
                ...(isWhereTutorMovedIt(move, lesson.startAt)
                  ? { freeAfterTutorMove: true }
                  : {}),
                ...(mayMove && mayCancel
                  ? {}
                  : {
                      academyHandles: [
                        ...(mayMove ? [] : ['move' as const]),
                        ...(mayCancel ? [] : ['cancel' as const]),
                      ],
                    }),
              };
            });
        }),
      )
    )
      .flat()
      .sort((left, right) => left.startAt.localeCompare(right.startAt));
    return { lessons: oncePerTutorLesson(lessons), until: until.toISOString() };
  }

  /** Free times the classroom's tutor may move one lesson to: free for them and the learner. */
  async listTutorRescheduleOptions(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    occurrence: string,
  ) {
    const key = parseInstant(occurrence, 'occurrenceKey');
    await requireTutorForEnrollment(
      this.prisma,
      authUserId,
      orgId,
      enrollmentId,
      'move_lessons',
      this.now(),
    );
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    requireLessonSelfService(context, 'tutor');
    if (context.status !== 'active') return [];
    const moved = await this.prisma.tutoringLessonChange.findFirst({
      where: { orgId, enrollmentId, occurrenceKey: key, kind: 'makeup' },
      select: { id: true },
    });
    if (moved) return [];
    const original = await findClassroomOccurrence(context, key, this.listOccurrences);
    if (!original) throw new NotFoundException('Scheduled lesson not found');
    return this.familyRescheduleOptions(this.prisma, context, original);
  }

  /** Whether the tutor can move one lesson to a time they picked, before they confirm. */
  async checkTutorReschedule(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    occurrence: string,
    start: string,
  ): Promise<TutorRescheduleCheckVM> {
    const key = parseInstant(occurrence, 'occurrenceKey');
    const startAt = parseInstant(start, 'startAt');
    await requireTutorForEnrollment(
      this.prisma,
      authUserId,
      orgId,
      enrollmentId,
      'move_lessons',
      this.now(),
    );
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    requireLessonSelfService(context, 'tutor');
    if (context.status !== 'active')
      throw new NotFoundException('Recurring classroom booking not found');
    const moved = await this.prisma.tutoringLessonChange.findFirst({
      where: { orgId, enrollmentId, occurrenceKey: key, kind: 'makeup' },
      select: { id: true },
    });
    if (moved) throw new ConflictException(LESSON_MOVED_ONCE);
    const original = await findClassroomOccurrence(context, key, this.listOccurrences);
    if (!original) throw new NotFoundException('Scheduled lesson not found');
    return this.checkTutorMove(this.prisma, context, original, startAt);
  }

  /**
   * The tutor cancels one lesson. A tutor cancellation is never charged to the
   * family: the billing evaluation releases any credit set aside for it.
   */
  async confirmTutorCancel(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: TutorCancelLessonPayload,
  ): Promise<LessonChangeResultVM> {
    const key = parseInstant(input.occurrenceKey, 'occurrenceKey');
    const reason = tutorReason(input.reason);
    const { row, context, recorded } = await this.prisma.$transaction(async (tx) => {
      await lockLesson(tx, orgId, enrollmentId, key);
      const actor = await requireTutorForEnrollment(
        tx,
        authUserId,
        orgId,
        enrollmentId,
        'cancel_lessons',
        this.now(),
      );
      const context = await readClassroomContext(tx, orgId, enrollmentId);
      const replay = await tx.tutoringLessonChange.findUnique({
        where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
      });
      if (replay) {
        if (
          replay.actorAccountId !== actor ||
          replay.kind !== 'cancellation' ||
          replay.enrollmentId !== enrollmentId ||
          replay.occurrenceKey.getTime() !== key.getTime()
        )
          throw new ConflictException('That operation key belongs to another change');
        return { row: replay, context, recorded: null };
      }
      requireLessonSelfService(context, 'tutor');
      if (!['active', 'paused'].includes(context.status))
        throw new NotFoundException('Recurring classroom booking not found');
      const lesson = await findClassroomOccurrence(context, key, this.listOccurrences);
      if (!lesson) throw new NotFoundException('Scheduled lesson not found');
      const now = this.now();
      if (lesson.startAt.getTime() <= now.getTime())
        throw new ConflictException('This lesson has already started');
      const policy = cancellationPolicyOf(context.policySnapshot);
      const decision = classifyCancellation({
        cancelledBy: 'tutor',
        lessonStartAt: lesson.startAt,
        now,
        policy,
      });
      await this.skipOnCalendar(tx, context, lesson, reason);
      const row = await tx.tutoringLessonChange.create({
        data: {
          orgId,
          enrollmentId,
          occurrenceKey: key,
          scheduleId: lesson.scheduleId,
          kind: 'cancellation',
          cancellation: decision.cancellation,
          policySnapshot: {
            ...policy,
            cutoffAt: decision.cutoffAt.toISOString(),
            cancelledAt: now.toISOString(),
            cancelledBy: 'tutor',
          },
          scheduledStartAt: lesson.startAt,
          scheduledEndAt: lesson.endAt,
          reason,
          actorAccountId: actor,
          operationKey: input.operationKey,
        },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'tutor', id: actor },
        'lesson_cancelled',
        row.id,
        reason,
        {
          enrollmentId,
          occurrenceKey: key.toISOString(),
          cancellation: decision.cancellation,
          billable: decision.billable,
          cutoffAt: decision.cutoffAt.toISOString(),
        },
      );
      await this.markForBilling(tx, orgId, enrollmentId, lesson.scheduleId, key);
      return { row, context, recorded: decision };
    });
    if (recorded)
      this.funnel.forUser(authUserId, BOOKING_FUNNEL_EVENTS.lessonCancelled, {
        orgId,
        enrollmentId,
        by: 'tutor',
        ...cancellationMetrics(recorded),
      });
    const billingStatus = await this.evaluate(orgId, enrollmentId, row.scheduleId, key);
    return { ...(await this.result(row, context)), billingStatus };
  }

  /**
   * The tutor moves one lesson to a time nothing else takes. It may be outside
   * their weekly hours once they were told so. No one approves it: the family may
   * pick another time once, or cancel free until the lesson starts.
   */
  async confirmTutorReschedule(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: TutorRescheduleLessonPayload,
  ): Promise<LessonChangeResultVM> {
    const key = parseInstant(input.occurrenceKey, 'occurrenceKey');
    const requestedStart = parseInstant(input.startAt, 'startAt');
    const reason = tutorReason(input.reason);
    const { row, context, recorded } = await this.prisma.$transaction(async (tx) => {
      await lockLesson(tx, orgId, enrollmentId, key);
      const actor = await requireTutorForEnrollment(
        tx,
        authUserId,
        orgId,
        enrollmentId,
        'move_lessons',
        this.now(),
      );
      const context = await readClassroomContext(tx, orgId, enrollmentId);
      const replay = await tx.tutoringLessonChange.findUnique({
        where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
      });
      if (replay) {
        if (
          replay.actorAccountId !== actor ||
          replay.kind !== 'makeup' ||
          replay.enrollmentId !== enrollmentId ||
          replay.occurrenceKey.getTime() !== key.getTime() ||
          replay.replacementStartAt?.getTime() !== requestedStart.getTime()
        )
          throw new ConflictException('That operation key belongs to another change');
        return { row: replay, context, recorded: false };
      }
      requireLessonSelfService(context, 'tutor');
      if (context.status !== 'active')
        throw new NotFoundException('Recurring classroom booking not found');
      const moved = await tx.tutoringLessonChange.findFirst({
        where: { orgId, enrollmentId, occurrenceKey: key, kind: 'makeup' },
        select: { id: true },
      });
      if (moved) throw new ConflictException(LESSON_MOVED_ONCE);
      const now = this.now();
      const original = await findClassroomOccurrence(context, key, this.listOccurrences);
      if (!original) throw new NotFoundException('Scheduled lesson not found');
      await takeBookingLocks(
        tx,
        bookingLockKeys(orgId, {
          tutorProfileIds: [context.tutorProfileId],
          learnerProfileIds: [context.learnerProfileId],
        }),
      );
      const check = await this.checkTutorMove(tx, context, original, requestedStart);
      if (check.refusal) throw new ConflictException(check.refusal);
      const { outsideAvailability } = check;
      if (outsideAvailability && !input.expectedOutsideAvailability)
        throw new ConflictException(
          'This time is outside your weekly hours now. Check it again.',
        );
      const replacement = { startAt: check.startAt, endAt: check.endAt };
      await this.moveOnCalendar(tx, context, original, key, replacement, reason, now);
      const row = await tx.tutoringLessonChange.create({
        data: {
          orgId,
          enrollmentId,
          scheduleId: original.scheduleId,
          occurrenceKey: key,
          kind: 'makeup',
          movedBy: 'tutor',
          policySnapshot: {
            ...cancellationPolicyOf(context.policySnapshot),
            outsideAvailability,
          },
          scheduledStartAt: original.startAt,
          scheduledEndAt: original.endAt,
          replacementStartAt: requestedStart,
          replacementEndAt: new Date(replacement.endAt),
          reason,
          actorAccountId: actor,
          operationKey: input.operationKey,
        },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'tutor', id: actor },
        'lesson_makeup_scheduled',
        row.id,
        reason,
        {
          enrollmentId,
          occurrenceKey: key.toISOString(),
          replacementStartAt: replacement.startAt,
          replacementEndAt: replacement.endAt,
          outsideAvailability,
        },
      );
      await this.markForBilling(tx, orgId, enrollmentId, original.scheduleId, key);
      return { row, context, recorded: true };
    });
    if (recorded)
      this.funnel.forUser(authUserId, BOOKING_FUNNEL_EVENTS.lessonMoved, {
        orgId,
        enrollmentId,
        by: 'tutor',
        makeUp: false,
        usedAllowance: false,
      });
    const billingStatus = await this.evaluate(orgId, enrollmentId, row.scheduleId, key);
    return { ...(await this.result(row, context)), billingStatus };
  }

  private async originalLesson(context: ClassroomContext, occurrenceKey: Date) {
    const scheduled = await findClassroomOccurrence(
      context,
      occurrenceKey,
      this.listOccurrences,
    );
    if (scheduled) return { ...scheduled, cancelled: false };
    const cancelled = await this.prisma.tutoringLessonChange.findFirst({
      where: {
        orgId: context.orgId,
        enrollmentId: context.enrollmentId,
        occurrenceKey,
        kind: 'cancellation',
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!cancelled) throw new NotFoundException('That lesson was not found.');
    return {
      scheduleId: cancelled.scheduleId,
      occurrenceKey,
      startAt: cancelled.scheduledStartAt,
      endAt: cancelled.scheduledEndAt,
      cancelled: true,
    };
  }

  /**
   * For lesson credit, puts back the reservation an earlier cancellation
   * released, so the make-up is paid from the same credit. When the family
   * has spent that credit since, nothing moves and the next top-up asks for it.
   */
  private async restoreReservation(
    tx: Tx,
    context: ClassroomContext,
    input: {
      occurrenceKey: Date;
      billingDate: string;
      actor: LedgerActor;
      operationKey: string;
    },
  ) {
    if (!context.billingAccountId) return 0;
    const changes =
      (await readPaymentOptionChanges(tx, context.orgId, [context.enrollmentId])).get(
        context.enrollmentId,
      ) ?? [];
    if (paymentOptionOn(context.booked, changes, input.billingDate) !== 'lesson_credit')
      return 0;
    await tx.$queryRaw`
      select id from public.family_billing_accounts
       where org_id = ${context.orgId}::uuid and id = ${context.billingAccountId}::uuid for update
    `;
    const reservation = await readLessonReservation(tx, {
      orgId: context.orgId,
      billingAccountId: context.billingAccountId,
      enrollmentId: context.enrollmentId,
      occurrenceKey: input.occurrenceKey,
    });
    const [released] = await tx.$queryRaw<Array<{ released: bigint | null }>>`
      select -sum(line.amount)::bigint as released
        from public.billing_ledger_lines line
       where line.posting_id = (
         select posting.id from public.billing_ledger_postings posting
          where posting.org_id = ${context.orgId}::uuid
            and posting.billing_account_id = ${context.billingAccountId}::uuid
            and posting.enrollment_id = ${context.enrollmentId}::uuid
            and posting.occurrence_key = ${input.occurrenceKey}::timestamptz
            and posting.entry_type = 'release'
          order by posting.created_at desc limit 1)
         and line.bucket in ('paid_reserved', 'promo_reserved')
    `;
    const balances = await readBalances(tx, context.billingAccountId);
    const amount = reservationToRestore({
      reservedMinor: reservation.paidMinor + reservation.promoMinor,
      releasedMinor: Number(released?.released ?? 0),
      availableMinor: balances.paid_available + balances.promo_available,
    });
    if (amount > 0)
      await postLedgerOperation(tx, {
        orgId: context.orgId,
        billingAccountId: context.billingAccountId,
        operationKey: `${input.operationKey}:reserve`,
        operation: { type: 'reservation', amountMinor: amount },
        lesson: {
          enrollmentId: context.enrollmentId,
          occurrenceKey: input.occurrenceKey,
          learnerProfileId: context.learnerProfileId,
          classroomId: context.classroomId,
        },
        actor: input.actor,
        reason: 'Make-up lesson scheduled; its credit is reserved again',
        requestSource: REQUEST_SOURCE,
      });
    return amount;
  }

  /**
   * Takes one lesson off the classroom calendar (an exception on its weekly
   * schedule) and drops any earlier move of it, inside the caller's transaction.
   */
  private async skipOnCalendar(
    tx: Tx,
    context: ClassroomContext,
    lesson: ScheduledOccurrence,
    reason: string,
  ) {
    const { orgId } = context;
    const key = lesson.occurrenceKey;
    const inserted = await tx.$executeRaw`
      insert into public.class_schedule_recurrence_exceptions
        (org_id, recurrence_id, occurrence_key, reason, suppress_notifications)
      select recurrence.org_id, recurrence.id, ${key}, ${reason}, false
        from public.class_schedule_recurrence recurrence
        join public.class_schedules schedule
          on schedule.id = recurrence.schedule_id and schedule.org_id = recurrence.org_id
       where recurrence.org_id = ${orgId}::uuid and schedule.id = ${lesson.scheduleId}::uuid
         and schedule.source_learning_space_id = ${context.classroomId}::uuid
         and schedule.source_kind = 'class_session'
         and recurrence.deleted_at is null and schedule.deleted_at is null
    `;
    if (inserted !== 1) throw new ConflictException('The recurring schedule changed');
    await this.dropOverride(tx, orgId, lesson.scheduleId, key);
    await this.announceCancellation(tx, context, lesson);
  }

  /** Forgets an earlier move of one lesson on the calendar. */
  private dropOverride(tx: Tx, orgId: string, scheduleId: string, key: Date) {
    return tx.$executeRaw`
      delete from public.class_schedule_recurrence_overrides override
      using public.class_schedule_recurrence recurrence
      where override.recurrence_id = recurrence.id
        and override.org_id = ${orgId}::uuid
        and recurrence.org_id = override.org_id
        and recurrence.schedule_id = ${scheduleId}::uuid
        and recurrence.deleted_at is null
        and override.occurrence_key = ${key}
    `;
  }

  /** Moves one lesson of the classroom's weekly schedule (an override), in the caller's transaction. */
  private async moveOnCalendar(
    tx: Tx,
    context: ClassroomContext,
    original: { scheduleId: string; occurrenceKey: Date; startAt: Date },
    key: Date,
    replacement: { startAt: string; endAt: string },
    reason: string,
    now: Date,
  ) {
    const { orgId } = context;
    const patch = JSON.stringify({ ...replacement, reason });
    // A moved lesson gets a new override: notices are sent once per override, so
    // reusing it would leave everyone with only the first move's notice.
    if (original.startAt.getTime() !== key.getTime())
      await this.dropOverride(tx, orgId, original.scheduleId, key);
    const updated = await tx.$executeRaw`
      insert into public.class_schedule_recurrence_overrides
        (org_id, recurrence_id, occurrence_key, patch, suppress_notifications)
      select recurrence.org_id, recurrence.id, ${key}, ${patch}::jsonb, false
        from public.class_schedule_recurrence recurrence
        join public.class_schedules schedule
          on schedule.org_id = recurrence.org_id and schedule.id = recurrence.schedule_id
       where recurrence.org_id = ${orgId}::uuid and schedule.id = ${original.scheduleId}::uuid
         and schedule.source_learning_space_id = ${context.classroomId}::uuid
         and schedule.source_kind = 'class_session'
         and recurrence.deleted_at is null and schedule.deleted_at is null
      on conflict (org_id, recurrence_id, occurrence_key) where deleted_at is null
      do update set patch = excluded.patch, suppress_notifications = false
    `;
    if (updated !== 1) throw new ConflictException('The recurring schedule changed');
    if (key.getTime() <= now.getTime())
      await this.announceOnCalendar(tx, 'session_reschedule', context, {
        ...original,
        startAt: new Date(replacement.startAt),
      });
  }

  private async cancelOnCalendar(
    accessToken: string,
    context: ClassroomContext,
    scheduleId: string,
    occurrenceKey: Date,
    reason: string,
  ) {
    await this.schedules.cancelScheduleSession(accessToken, {
      orgId: context.orgId,
      scheduleId,
      occurrenceKey: occurrenceKey.toISOString(),
      reason: reason.trim(),
      suppressNotifications: false,
    });
  }

  /**
   * The calendar triggers announce a cancellation only while the lesson's
   * original time is ahead, and name that time. A moved lesson is announced
   * here with the time it was really due, or the tutor could still turn up.
   */
  private async announceCancellation(
    tx: Tx,
    context: ClassroomContext,
    lesson: ScheduledOccurrence,
  ) {
    if (
      lesson.startAt.getTime() !== lesson.occurrenceKey.getTime() &&
      lesson.startAt.getTime() > this.now().getTime()
    )
      await this.announceOnCalendar(tx, 'session_cancel', context, lesson);
  }

  /** Queues the members' calendar notice; the triggers use the same key, so one is sent. */
  private async announceOnCalendar(
    tx: Tx,
    kind: 'session_cancel' | 'session_reschedule',
    context: ClassroomContext,
    lesson: { scheduleId: string; occurrenceKey: Date; startAt: Date },
  ) {
    const [table, idKey] =
      kind === 'session_cancel'
        ? (['class_schedule_recurrence_exceptions', 'exceptionId'] as const)
        : (['class_schedule_recurrence_overrides', 'overrideId'] as const);
    await tx.$queryRaw`
      select public.enqueue_event_outbox(
               change.org_id, ${kind}, ${`${kind}:`} || change.id::text,
               jsonb_build_object(${idKey}::text, change.id,
                                  'startAt', ${lesson.startAt.toISOString()}::text),
               ${table}, change.id, ${kind}, null, now(),
               change.created_by, change.updated_by)::text as id
        from public.${Prisma.raw(table)} change
        join public.class_schedule_recurrence recurrence
          on recurrence.org_id = change.org_id and recurrence.id = change.recurrence_id
       where change.org_id = ${context.orgId}::uuid and change.deleted_at is null
         and change.occurrence_key = ${lesson.occurrenceKey}::timestamptz
         and recurrence.schedule_id = ${lesson.scheduleId}::uuid
         and recurrence.deleted_at is null
    `;
  }

  /** Lets the billing sweep find the lesson even if the immediate evaluation fails. */
  private async markForBilling(
    tx: Tx,
    orgId: string,
    enrollmentId: string,
    scheduleId: string,
    occurrenceKey: Date,
  ) {
    await tx.$executeRaw`
      insert into public.lesson_billing_states
        (org_id, enrollment_id, occurrence_key, schedule_id, status, next_check_at)
      values (${orgId}::uuid, ${enrollmentId}::uuid, ${occurrenceKey}::timestamptz,
              ${scheduleId}::uuid, 'waiting', now())
      on conflict (org_id, enrollment_id, occurrence_key) do update
        set next_check_at = now()
    `;
  }

  /** Applies the change to billing now; the sweep retries anything that fails. */
  private async evaluate(
    orgId: string,
    enrollmentId: string,
    scheduleId: string,
    occurrenceKey: Date,
  ): Promise<string | null> {
    const scope = { orgId, enrollmentId, scheduleId, occurrenceKey };
    try {
      const applied = await this.charges.evaluate(scope, this.now());
      return applied?.status ?? null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Lesson change not posted yet for ${enrollmentId}: ${message}`);
      await recordLessonEvaluationFailure(this.prisma, scope, message, this.now());
      return 'failed';
    }
  }

  private existing(orgId: string, enrollmentId: string, operationKey: string) {
    return this.prisma.tutoringLessonChange
      .findUnique({ where: { orgId_operationKey: { orgId, operationKey } } })
      .then((row) => {
        if (row && row.enrollmentId !== enrollmentId)
          throw new ConflictException({
            code: 'operation_key_reused',
            message: 'That operation key belongs to another change.',
          });
        return row;
      });
  }

  private async result(
    row: {
      id: string;
      enrollmentId: string;
      occurrenceKey: Date;
      kind: string;
      cancellation: string | null;
      policySnapshot: Prisma.JsonValue;
      replacementStartAt: Date | null;
      reservedAgainMinor: bigint;
      allowanceMonth: Date | null;
    },
    context: ClassroomContext,
  ): Promise<LessonChangeResultVM> {
    const snapshot = (row.policySnapshot ?? {}) as Record<string, unknown>;
    const policy = cancellationPolicyOf(snapshot);
    return {
      changeId: row.id,
      enrollmentId: row.enrollmentId,
      occurrenceKey: row.occurrenceKey.toISOString(),
      kind: row.kind === 'makeup' ? 'makeup' : 'cancellation',
      cancellation: (row.cancellation as LessonChangeResultVM['cancellation']) ?? null,
      billable:
        row.kind === 'makeup'
          ? null
          : row.cancellation === 'family_late' &&
            policy.lateCancellationBillable &&
            !row.allowanceMonth,
      cutoffAt: typeof snapshot.cutoffAt === 'string' ? snapshot.cutoffAt : null,
      replacementStartAt: row.replacementStartAt?.toISOString() ?? null,
      reservedAgainMinor: Number(row.reservedAgainMinor),
      billingStatus:
        (
          await this.prisma.lessonBillingState.findUnique({
            where: {
              orgId_enrollmentId_occurrenceKey: {
                orgId: context.orgId,
                enrollmentId: row.enrollmentId,
                occurrenceKey: row.occurrenceKey,
              },
            },
            select: { status: true },
          })
        )?.status ?? null,
    };
  }

  private async audit(
    tx: Tx,
    orgId: string,
    actor: ChangeActor,
    action: string,
    targetId: string,
    reason: string,
    afterValues: Record<string, unknown>,
  ) {
    await recordBillingAudit(tx, {
      orgId,
      actorKind: actor.kind,
      actorId: actor.id,
      action,
      targetId,
      reason: reason.trim(),
      requestSource: REQUEST_SOURCE,
      beforeValues: {},
      afterValues: afterValues as Prisma.InputJsonValue,
    });
  }
}

/** A cancellation as the pilot metrics count it: options only, no amounts. */
function cancellationMetrics(decision: ReturnType<typeof classifyCancellation>) {
  return {
    cancellation: decision.cancellation,
    charged: decision.billable,
    usedAllowance: decision.covered,
  };
}

/** What a forgiven late cancellation records for audit (#370). */
function allowanceAudit(row: {
  allowanceNumber: number | null;
  makeUpBy: Date | null;
  tutorShareMinor: bigint | null;
}) {
  return row.allowanceNumber
    ? {
        allowanceNumber: row.allowanceNumber,
        makeUpBy: row.makeUpBy?.toISOString().slice(0, 10) ?? null,
        tutorShareMinor: Number(row.tutorShareMinor ?? 0),
      }
    : {};
}

/** A group lesson is one lesson for its tutor, with every student's name on it. */
function oncePerTutorLesson(lessons: readonly MyLessonVM[]): MyLessonVM[] {
  const taught = new Map<string, MyLessonVM>();
  return lessons.flatMap((lesson) => {
    if (lesson.role !== 'tutor') return [lesson];
    const key = `${lesson.scheduleId}:${lesson.occurrenceKey}`;
    const first = taught.get(key);
    if (!first) {
      const kept = { ...lesson };
      taught.set(key, kept);
      return [kept];
    }
    first.learnerName =
      [first.learnerName, lesson.learnerName].filter(Boolean).join(', ') || null;
    return [];
  });
}

const LESSON_MOVED_ONCE = 'This lesson has already been moved once.';
const TUTOR_MOVE_BUSY =
  'You or the student already have something then, or the organization is closed. Choose another time.';

export function moveNoticeHours(context: Pick<ClassroomContext, 'policySnapshot'>) {
  const notice = context.policySnapshot.familyMoveNoticeHours;
  return typeof notice === 'number' && Number.isFinite(notice)
    ? notice
    : DEFAULT_FAMILY_MOVE_NOTICE_HOURS;
}

const LESSON_MOVE = {
  movedBy: true,
  scheduledStartAt: true,
  scheduledEndAt: true,
  replacementStartAt: true,
} as const;
type LessonMove = Prisma.TutoringLessonChangeGetPayload<{ select: typeof LESSON_MOVE }>;

/** True when the tutor put the lesson where it is now. */
function isWhereTutorMovedIt(move: LessonMove | null, startAt: Date) {
  return (
    move?.movedBy === 'tutor' && move.replacementStartAt?.getTime() === startAt.getTime()
  );
}

/** A lesson moves once; the family may also answer the tutor's move with one of their own. */
function familyCanMove(move: LessonMove | null, startAt: Date) {
  return !move || isWhereTutorMovedIt(move, startAt);
}

/** A tutor says why: the family sees it with the change. */
function tutorReason(value: string) {
  const reason = value?.trim() ?? '';
  if (reason.length < 3) throw new BadRequestException('Say why the lesson is changing');
  if (reason.length > 500) throw new BadRequestException('Reason is too long');
  return reason;
}

/**
 * Resolves the caller as the booked classroom's own tutor (active account,
 * educator profile), before anything about the booking is read, and refuses when
 * the academy has turned the option off for them in this subject (ADR-032).
 */
async function requireTutorForEnrollment(
  db: Pick<Tx, '$queryRaw'>,
  authUserId: string,
  orgId: string,
  enrollmentId: string,
  option: TutorOptionKey,
  now: Date,
) {
  const [tutor] = await db.$queryRaw<
    Array<{ accountId: string; tutorProfileId: string; subjectId: string | null }>
  >`
    select account.id as "accountId", profile.id as "tutorProfileId",
           enrollment.subject_id as "subjectId"
      from public.tutoring_enrollments enrollment
      join public.profiles profile
        on profile.org_id = enrollment.org_id and profile.id = enrollment.tutor_profile_id
      join public.accounts account
        on account.org_id = profile.org_id and account.id = profile.account_id
     where enrollment.org_id = ${orgId}::uuid and enrollment.id = ${enrollmentId}::uuid
       and account.auth_user_id = ${authUserId}::uuid
       and account.status = 'active' and account.deleted_at is null
       and profile.kind = 'educator' and profile.deleted_at is null
     limit 1
  `;
  if (!tutor)
    throw new ForbiddenException('Only the classroom’s tutor can change this lesson');
  await requireTutorOption(
    db,
    orgId,
    { tutorProfileId: tutor.tutorProfileId, subjectId: tutor.subjectId },
    option,
    now,
  );
  return tutor.accountId;
}

/** Locks one lesson on several bookings, always in the same order. */
async function lockLessons(
  tx: Tx,
  bookings: ReadonlyArray<Pick<ClassroomContext, 'orgId' | 'enrollmentId'>>,
  occurrenceKey: Date,
) {
  const ordered = [...bookings].sort((a, b) =>
    a.enrollmentId < b.enrollmentId ? -1 : 1,
  );
  for (const booking of ordered)
    await lockLesson(tx, booking.orgId, booking.enrollmentId, occurrenceKey);
}

/** One change at a time per lesson. */
async function lockLesson(
  tx: Tx,
  orgId: string,
  enrollmentId: string,
  occurrenceKey: Date,
) {
  const key = `${orgId}:lesson:${enrollmentId}:${occurrenceKey.toISOString()}`;
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

function parseInstant(value: string, name: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new BadRequestException(`Invalid ${name}`);
  return date;
}
