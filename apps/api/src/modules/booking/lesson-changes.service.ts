import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  CancelLessonPayload,
  CorrectAttendancePayload,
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

  constructor(
    private readonly prisma: PrismaService,
    private readonly schedules: SchedulesService,
    private readonly charges: LessonChargesService,
  ) {}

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
