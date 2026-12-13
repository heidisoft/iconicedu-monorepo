import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import type {
  CancelLessonPayload,
  ConfirmFamilyReschedulePayload,
  ConfirmFamilySkipPayload,
  CorrectAttendancePayload,
  FamilySkipPreviewVM,
  FamilyUpcomingLessonVM,
  LessonChangeResultVM,
  ScheduleMakeUpPayload,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  postLedgerOperation,
  readBalances,
  readLessonReservation,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { recordLessonEvaluationFailure } from '@iconicedu/api/modules/billing/lesson-charge.repository';
import { lessonChargeKey } from '@iconicedu/api/modules/billing/lesson-charge-plan';
import {
  listScheduledOccurrences,
  type OccurrenceLister,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { LessonChargesService } from '@iconicedu/api/modules/billing/lesson-charges.service';
import {
  paymentOptionOn,
  readPaymentOptionChanges,
} from '@iconicedu/api/modules/billing/payment-option-schedule';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { requireGuardianForFamily } from './booking-access';
import { DEFAULT_NEW_CLASS_NOTICE_DAYS } from './booking-notice';
import { bookingLockKeys, takeBookingLocks } from './booking-conflict-guard';
import { familyRescheduleCandidates } from './family-reschedule-options';
import { guardianFeatureEnabled } from './guardian-feature-flag';
import { parseAvailability } from './tutor-availability-reader';
import { isValidTimezone } from '@iconicedu/utils';
import {
  findClassroomOccurrence,
  findOccupancyConflicts,
  localDateOf,
  readClassroomContext,
  type ClassroomContext,
} from './lesson-change-context';
import {
  cancellationPolicyOf,
  classifyCancellation,
  previewFamilySkip,
  reservationToRestore,
  resolutionOfCorrection,
} from './lesson-change-policy';

type Tx = Prisma.TransactionClient;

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
  /** `enable-family-lesson-self-service`, checked before any transaction. */
  familySelfServiceEnabled = (authUserId: string, orgId: string) =>
    guardianFeatureEnabled(
      this.prisma,
      platformFeatureFlagKeys.enableFamilyLessonSelfService,
      authUserId,
      orgId,
    );

  constructor(
    private readonly prisma: PrismaService,
    private readonly schedules: SchedulesService,
    private readonly charges: LessonChargesService,
  ) {}

  private async requireFamilySelfService(authUserId: string, orgId: string) {
    if (!(await this.familySelfServiceEnabled(authUserId, orgId)))
      throw new NotFoundException('Changing lessons yourself is not available yet.');
  }

  async listFamilyUpcomingLessons(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
  ): Promise<FamilyUpcomingLessonVM[]> {
    await this.requireFamilySelfService(authUserId, orgId);
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    if (context.kind !== 'recurring' || !['active', 'paused'].includes(context.status)) {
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
    await this.requireFamilySelfService(authUserId, orgId);
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const key = parseInstant(occurrence, 'occurrenceKey');
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    if (context.kind !== 'recurring' || context.status !== 'active') return [];
    const original = await findClassroomOccurrence(context, key, this.listOccurrences);
    if (!original) throw new NotFoundException('Scheduled lesson not found');
    const moved = await this.prisma.tutoringLessonChange.findFirst({
      where: { orgId, enrollmentId, occurrenceKey: key, kind: 'makeup' },
      select: { id: true },
    });
    if (moved) return [];
    return this.familyRescheduleOptions(this.prisma, context, original);
  }

  private async familyRescheduleOptions(
    db: Tx,
    context: ClassroomContext,
    original: { startAt: Date; endAt: Date },
  ) {
    const { orgId } = context;
    const [tutor] = await db.$queryRaw<
      Array<{ timezone: string; availability: unknown }>
    >`
      select profile.timezone, availability.availability
        from public.educator_availabilities availability
        join public.profiles profile on profile.org_id = availability.org_id
          and profile.id = availability.profile_id
        join public.accounts account on account.org_id = profile.org_id
          and account.id = profile.account_id
       where availability.org_id = ${orgId}::uuid
         and availability.profile_id = ${context.tutorProfileId}::uuid
         and availability.deleted_at is null and 'one-one' = any(availability.class_types)
         and profile.deleted_at is null and account.deleted_at is null and account.status = 'active'
    `;
    const availability = parseAvailability(tutor?.availability);
    if (!tutor || !availability || !isValidTimezone(tutor.timezone)) return [];
    const notice = context.policySnapshot.newClassNoticeDays;
    const candidates = familyRescheduleCandidates({
      original,
      now: this.now(),
      noticeDays:
        typeof notice === 'number' && Number.isFinite(notice)
          ? notice
          : DEFAULT_NEW_CLASS_NOTICE_DAYS,
      timezone: tutor.timezone,
      availability,
    });
    const conflicts = new Set(
      await findOccupancyConflicts(db, {
        orgId,
        tutorProfileId: context.tutorProfileId,
        learnerProfileId: context.learnerProfileId,
        classroomScheduleIds: [],
        proposed: candidates,
      }),
    );
    return candidates.filter((candidate) => !conflicts.has(candidate));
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
    await this.requireFamilySelfService(authUserId, orgId);
    const { row, context } = await this.prisma.$transaction(async (tx) => {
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
        return { row: replay, context };
      }
      if (context.kind !== 'recurring' || context.status !== 'active') {
        throw new NotFoundException('Recurring classroom booking not found');
      }
      await takeBookingLocks(
        tx,
        bookingLockKeys(orgId, {
          tutorProfileIds: [context.tutorProfileId],
          learnerProfileIds: [context.learnerProfileId],
        }),
      );
      const moved = await tx.tutoringLessonChange.findFirst({
        where: { orgId, enrollmentId, occurrenceKey: key, kind: 'makeup' },
        select: { id: true },
      });
      if (moved) throw new ConflictException('This lesson already has a make-up');
      const original = await findClassroomOccurrence(context, key, this.listOccurrences);
      if (!original) throw new NotFoundException('Scheduled lesson not found');
      const options = await this.familyRescheduleOptions(tx, context, original);
      const replacement = options.find(
        (option) => Date.parse(option.startAt) === requestedStart.getTime(),
      );
      if (!replacement)
        throw new ConflictException('This replacement time is no longer available');
      const patch = JSON.stringify({ ...replacement, reason });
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
      const row = await tx.tutoringLessonChange.create({
        data: {
          orgId,
          enrollmentId,
          scheduleId: original.scheduleId,
          occurrenceKey: key,
          kind: 'makeup',
          policySnapshot: { ...cancellationPolicyOf(context.policySnapshot) },
          scheduledStartAt: original.startAt,
          scheduledEndAt: original.endAt,
          replacementStartAt: requestedStart,
          replacementEndAt: new Date(replacement.endAt),
          reason,
          actorAccountId: actor,
          operationKey: input.operationKey,
        },
      });
      await this.audit(tx, orgId, actor, 'lesson_makeup_scheduled', row.id, reason, {
        enrollmentId,
        occurrenceKey: key.toISOString(),
        replacementStartAt: replacement.startAt,
        replacementEndAt: replacement.endAt,
        reservedAgainMinor: 0,
      });
      await this.markForBilling(tx, orgId, enrollmentId, original.scheduleId, key);
      return { row, context };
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
    await this.requireFamilySelfService(authUserId, orgId);
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const key = parseInstant(occurrence, 'occurrenceKey');
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    if (context.kind !== 'recurring' || !['active', 'paused'].includes(context.status)) {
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
    const preview = previewFamilySkip({
      lessonStartAt: lesson.startAt,
      now: this.now(),
      policy: cancellationPolicyOf(context.policySnapshot),
      reservedMinor: reservation ? reservation.paidMinor + reservation.promoMinor : 0,
    });
    if (!preview) throw new ConflictException('This lesson has already started');
    return {
      ...preview,
      cutoffAt: preview.cutoffAt.toISOString(),
      currency: context.currency,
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
    const reason = 'Lesson skipped by the family';
    await this.requireFamilySelfService(authUserId, orgId);
    const { row, context } = await this.prisma.$transaction(async (tx) => {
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
          replay.reason !== reason ||
          replay.enrollmentId !== enrollmentId ||
          replay.occurrenceKey.getTime() !== key.getTime()
        )
          throw new ConflictException('That operation key belongs to another change');
        return { row: replay, context };
      }
      if (
        context.kind !== 'recurring' ||
        !['active', 'paused'].includes(context.status)
      ) {
        throw new NotFoundException('Recurring classroom booking not found');
      }
      const lesson = await findClassroomOccurrence(context, key, this.listOccurrences);
      if (!lesson) throw new NotFoundException('Scheduled lesson not found');
      const now = this.now();
      const policy = cancellationPolicyOf(context.policySnapshot);
      const decision = previewFamilySkip({
        lessonStartAt: lesson.startAt,
        now,
        policy,
        reservedMinor: 0,
      });
      if (!decision) throw new ConflictException('This lesson has already started');
      if (decision.billable !== input.expectedBillable) {
        throw new ConflictException('The cancellation terms changed. Review them again.');
      }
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
      await tx.$executeRaw`
        delete from public.class_schedule_recurrence_overrides override
        using public.class_schedule_recurrence recurrence
        where override.recurrence_id = recurrence.id
          and override.org_id = ${orgId}::uuid
          and recurrence.org_id = override.org_id
          and recurrence.schedule_id = ${lesson.scheduleId}::uuid
          and recurrence.deleted_at is null
          and override.occurrence_key = ${key}
      `;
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
          },
          scheduledStartAt: lesson.startAt,
          scheduledEndAt: lesson.endAt,
          reason,
          actorAccountId: actor,
          operationKey: input.operationKey,
        },
      });
      await this.audit(tx, orgId, actor, 'lesson_cancelled', row.id, reason, {
        enrollmentId,
        occurrenceKey: key.toISOString(),
        cancellation: decision.cancellation,
        billable: decision.billable,
        cutoffAt: decision.cutoffAt.toISOString(),
      });
      await this.markForBilling(tx, orgId, enrollmentId, lesson.scheduleId, key);
      return { row, context };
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
    const policy = cancellationPolicyOf(context.policySnapshot);
    const now = this.now();
    const decision = classifyCancellation({
      cancelledBy: input.cancelledBy,
      lessonStartAt: occurrence.startAt,
      now,
      policy,
    });
    const change = await this.prisma.$transaction(
      async (tx) => {
        await lockLesson(tx, orgId, enrollmentId, occurrenceKey);
        const row = await tx.tutoringLessonChange.create({
          data: {
            orgId,
            enrollmentId,
            scheduleId: occurrence.scheduleId,
            occurrenceKey,
            kind: 'cancellation',
            cancellation: decision.cancellation,
            policySnapshot: {
              ...policy,
              cutoffAt: decision.cutoffAt.toISOString(),
              cancelledAt: now.toISOString(),
              cancelledBy: input.cancelledBy,
            },
            scheduledStartAt: occurrence.startAt,
            scheduledEndAt: occurrence.endAt,
            reason: input.reason.trim(),
            actorAccountId: staffId,
            operationKey: input.operationKey,
          },
        });
        await this.audit(tx, orgId, staffId, 'lesson_cancelled', row.id, input.reason, {
          enrollmentId,
          occurrenceKey: occurrenceKey.toISOString(),
          cancellation: decision.cancellation,
          billable: decision.billable,
          cutoffAt: decision.cutoffAt.toISOString(),
        });
        await this.markForBilling(
          tx,
          orgId,
          enrollmentId,
          occurrence.scheduleId,
          occurrenceKey,
        );
        // The calendar is updated while the lesson is locked; a refused write undoes the record.
        await this.cancelOnCalendar(
          accessToken,
          context,
          occurrence.scheduleId,
          occurrenceKey,
          input.reason,
        );
        return row;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    const billingStatus = await this.evaluate(
      orgId,
      enrollmentId,
      change.scheduleId,
      occurrenceKey,
    );
    return { ...(await this.result(change, context)), billingStatus };
  }

  async correctAttendance(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: CorrectAttendancePayload,
  ): Promise<LessonChangeResultVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.operate');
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
    const resolved = await this.charges.resolve(authUserId, orgId, {
      enrollmentId,
      occurrenceKey,
      decision,
      verifiedMinutes,
      reason: input.reason,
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
    const conflicts = await findOccupancyConflicts(this.prisma, {
      orgId,
      tutorProfileId: context.tutorProfileId,
      learnerProfileId: context.learnerProfileId,
      classroomScheduleIds: context.scheduleIds,
      proposed: [{ startAt: startAt.toISOString(), endAt: endAt.toISOString() }],
    });
    if (conflicts.length)
      throw new ConflictException({
        code: 'booking_conflict',
        message: 'The tutor or learner is busy then. Choose another time.',
        conflicts,
      });

    const change = await this.prisma.$transaction(
      async (tx) => {
        await lockLesson(tx, orgId, enrollmentId, occurrenceKey);
        const made = await tx.tutoringLessonChange.findFirst({
          where: { orgId, enrollmentId, occurrenceKey, kind: 'makeup' },
          select: { id: true },
        });
        if (made)
          throw new ConflictException({
            code: 'makeup_exists',
            message: 'This lesson already has a make-up.',
          });
        const reservedAgainMinor = await this.restoreReservation(tx, context, {
          occurrenceKey,
          billingDate: localDateOf(startAt, context.timezone),
          staffId,
          operationKey: input.operationKey,
        });
        const row = await tx.tutoringLessonChange.create({
          data: {
            orgId,
            enrollmentId,
            scheduleId: original.scheduleId,
            occurrenceKey,
            kind: 'makeup',
            policySnapshot: cancellationPolicyOf(
              context.policySnapshot,
            ) as unknown as Prisma.InputJsonValue,
            scheduledStartAt: original.startAt,
            scheduledEndAt: original.endAt,
            replacementStartAt: startAt,
            replacementEndAt: endAt,
            reservedAgainMinor: BigInt(reservedAgainMinor),
            reason: input.reason.trim(),
            actorAccountId: staffId,
            operationKey: input.operationKey,
          },
        });
        await this.audit(
          tx,
          orgId,
          staffId,
          'lesson_makeup_scheduled',
          row.id,
          input.reason,
          {
            enrollmentId,
            occurrenceKey: occurrenceKey.toISOString(),
            replacementStartAt: startAt.toISOString(),
            replacementEndAt: endAt.toISOString(),
            reservedAgainMinor,
          },
        );
        await this.markForBilling(
          tx,
          orgId,
          enrollmentId,
          original.scheduleId,
          occurrenceKey,
        );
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
    const billingStatus = await this.evaluate(
      orgId,
      enrollmentId,
      change.scheduleId,
      occurrenceKey,
    );
    return { ...(await this.result(change, context)), billingStatus };
  }

  private async originalLesson(context: ClassroomContext, occurrenceKey: Date) {
    const scheduled = await findClassroomOccurrence(
      context,
      occurrenceKey,
      this.listOccurrences,
    );
    if (scheduled) return scheduled;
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
      staffId: string;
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
        actor: { kind: 'staff', id: input.staffId },
        reason: 'Make-up lesson scheduled; its credit is reserved again',
        requestSource: REQUEST_SOURCE,
      });
    return amount;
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
          : row.cancellation === 'family_late' && policy.lateCancellationBillable,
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
    staffId: string,
    action: string,
    targetId: string,
    reason: string,
    afterValues: Record<string, unknown>,
  ) {
    await tx.billingAuditEvent.create({
      data: {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action,
        targetId,
        reason: reason.trim(),
        requestSource: REQUEST_SOURCE,
        beforeValues: {},
        afterValues: afterValues as Prisma.InputJsonValue,
      },
    });
  }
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
