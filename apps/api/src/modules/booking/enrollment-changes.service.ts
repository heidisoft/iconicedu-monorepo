import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { familyPricingForBooked } from '@iconicedu/api/modules/billing/family-currency';
import { familyPayableMinor } from '@iconicedu/api/modules/billing/effective-lesson-quote';
import type { Prisma } from '@prisma/client';
import { expandRecurringEvents } from '@iconicedu/live-sessions-core';
import { toUtcFromLocal } from '@iconicedu/utils';
import {
  type IntroductoryGuaranteeResultVM,
  type IntroductoryGuaranteeVM,
} from '@iconicedu/shared-types';
import type {
  ApplyEnrollmentChangePayload,
  BookingLessonVM,
  EnrollmentChangeHistoryVM,
  EnrollmentChangeInput,
  EnrollmentChangeKind,
  EnrollmentChangeLessonVM,
  EnrollmentChangePreviewVM,
  EnrollmentChangeResultVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { enqueueBillingNotice } from '@iconicedu/api/modules/billing/billing-notice-event';
import { noticeEndingOffers } from '@iconicedu/api/modules/billing/offer-endings';
import {
  ensureBillingAccount,
  type LedgerActor,
  postLedgerOperation,
  readBalances,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { CreditRefundsService } from '@iconicedu/api/modules/billing/credit-refunds.service';
import {
  enrollmentTermsOn,
  readEnrollmentChanges,
} from '@iconicedu/api/modules/billing/lesson-change-terms';
import type { LessonPriceSnapshot } from '@iconicedu/api/modules/billing/lesson-charge-plan';
import {
  listScheduledOccurrences,
  priceEnrolledLesson,
  type OccurrenceLister,
  type ScheduledOccurrence,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { ReminderReconcileService } from '@iconicedu/api/modules/reminders/reminder-reconcile.service';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { requireGuardianForFamily } from './booking-access';
import { proposedSchedule } from './booking-conflict-guard';
import { readStaffBookingLearnerContext } from './booking-learner-context';
import {
  enrollmentChangeRefusal,
  planReservationMoves,
  weekdayOf,
} from './enrollment-change-plan';
import { introductoryGuarantee, introductoryLessonKeys } from './introductory-guarantee';
import {
  classmateKey,
  findOccupancyConflicts,
  localDateOf,
  readClassmateContexts,
  readClassroomContext,
  readReservationsFrom,
  type ClassroomContext,
} from './lesson-change-context';
import { payOn } from '@iconicedu/api/modules/billing/tutor-pay-fx';
import {
  billingAction,
  recordBillingAudit,
} from '@iconicedu/api/modules/audit/billing-audit';
import {
  agreedHourlyOf,
  readUsualPrice,
} from '@iconicedu/api/modules/billing/usual-price';
import { studentPricingOn } from '@iconicedu/api/modules/billing/class-pay-share';

type Tx = Prisma.TransactionClient;

const REQUEST_SOURCE = 'booking-api';
const DAY_MS = 24 * 60 * 60_000;
const GUARANTEE_REASON = 'Not a fit after the introductory lesson';
/** How far ahead a preview lists lessons for open-ended changes. */
const PREVIEW_WEEKS = 8;

/** Changes to one student's place, not to the class they share. */
const AWAY_KINDS: ReadonlySet<EnrollmentChangeKind> = new Set([
  'pause',
  'resume',
  'withdrawal',
]);

const changesWholeClass = (kind: EnrollmentChangeKind) =>
  kind === 'tutor' || kind === 'time' || kind === 'subject';

/** Changes after which staff can keep the class's price or use the new usual one. */
const mayApplyNewRate = (kind: EnrollmentChangeKind) =>
  kind === 'tutor' || kind === 'subject' || kind === 'grade';

/** Reads prices as if nothing were set for what the class pays its tutor. */
function withoutClassPay(
  reader: Tx['tutoringPricingSetting'],
): Pick<Tx['tutoringPricingSetting'], 'findMany'> {
  const findMany = async (args: Prisma.TutoringPricingSettingFindManyArgs) =>
    (await reader.findMany(args)).filter((row) => row.kind !== 'classroom_rate');
  return { findMany } as unknown as Pick<Tx['tutoringPricingSetting'], 'findMany'>;
}

interface PricingBasis {
  pricedAt: Date;
  baseMinutes?: number;
  quote: { pricing?: Array<{ startAt: string; snapshot: LessonPriceSnapshot }> };
}

type GuaranteePreview = EnrollmentChangePreviewVM & { guaranteeRefundMinor: number };
type ChangeActor = LedgerActor & { kind: 'staff' | 'guardian'; id: string };

interface PlannedChange {
  context: ClassroomContext;
  preview: EnrollmentChangePreviewVM;
  /** Lessons on the calendar the change affects, keyed as billing keys them. */
  affected: ScheduledOccurrence[];
  /** New-time lessons, for a time change. */
  replacements: Array<{ startAt: Date; endAt: Date }>;
  released: Array<{ occurrenceKey: Date; reservedMinor: number }>;
  scheduleTimezone: string;
  pauseKeys: string[];
}

/**
 * TASK-016: effective-dated tutor, time, subject, pause, resume, withdrawal
 * and billing-family changes for a booked classroom, following the payment
 * option switch (TASK-010): a dated row, a staff preview and an apply that
 * is audited, idempotent by operation key and told to the family.
 *
 * Lessons before the date keep their tutor, family and rate: billing reads
 * every lesson under the terms on its own date (lesson-change-terms). The
 * schedule is changed through the schedules service with the staff member's
 * own session, so the booking conflict guard and reminders apply; replacement
 * lessons are rechecked against the tutor's and learner's other schedules,
 * holds and closures before anything moves. Lesson credit is released or
 * moved in the ledger, never refunded through Stripe; on withdrawal staff
 * choose to refund unused credit (TASK-012) or keep it.
 */
@Injectable()
export class EnrollmentChangesService {
  private readonly logger = new Logger(EnrollmentChangesService.name);
  /** Test seams. */
  now: () => Date = () => new Date();
  listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(
    private readonly prisma: PrismaService,
    private readonly schedules: SchedulesService,
    private readonly refunds: CreditRefundsService,
    private readonly reminders: ReminderReconcileService,
  ) {}

  async preview(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: EnrollmentChangeInput,
  ): Promise<EnrollmentChangePreviewVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    return (await this.planClass(this.prisma, orgId, enrollmentId, input)).planned
      .preview;
  }

  async apply(
    authUserId: string,
    accessToken: string,
    orgId: string,
    enrollmentId: string,
    input: ApplyEnrollmentChangePayload,
  ): Promise<EnrollmentChangeResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const replay = await this.prisma.tutoringEnrollmentChange.findUnique({
      where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
    });
    if (replay) {
      if (replay.enrollmentId !== enrollmentId)
        throw new ConflictException({
          code: 'operation_key_reused',
          message: 'That operation key belongs to another change.',
        });
      return {
        changeId: replay.id,
        preview: replay.preview as unknown as EnrollmentChangePreviewVM,
        refundRequestId: await this.refundAfter(authUserId, orgId, replay.id),
      };
    }

    const result = await this.prisma.$transaction(
      (tx) =>
        this.commit(tx, orgId, enrollmentId, input, accessToken, {
          kind: 'staff',
          id: staffId,
        }),
      { timeout: 120_000, maxWait: 10_000 },
    );
    await this.reconcileReminders(orgId, result.preview, input.kind);
    return {
      changeId: result.changeId,
      preview: {
        ...result.preview,
        history: await this.history(orgId, enrollmentId),
      },
      refundRequestId: await this.refundAfter(authUserId, orgId, result.changeId),
    };
  }

  /**
   * ADR-043 §5: records a student's new grade for one class, with or without its usual
   * price. A retry with the same operation key records nothing more.
   */
  async recordGrade(
    orgId: string,
    enrollmentId: string,
    staffId: string,
    input: {
      gradeId: string;
      applyNewRate: boolean;
      effectiveFrom: string;
      reason: string;
      operationKey: string;
    },
  ) {
    await this.prisma.$transaction(
      async (tx) => {
        const replay = await tx.tutoringEnrollmentChange.findUnique({
          where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
          select: { id: true },
        });
        if (!replay)
          await this.commit(tx, orgId, enrollmentId, { kind: 'grade', ...input }, '', {
            kind: 'staff',
            id: staffId,
          });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  }

  /** Plans, applies and records one change inside the caller's transaction. */
  private async commit(
    tx: Tx,
    orgId: string,
    enrollmentId: string,
    input: ApplyEnrollmentChangePayload,
    accessToken: string,
    actor: ChangeActor,
    /** Extra facts to keep with the change; its row is append-only. */
    facts: Record<string, unknown> = {},
  ) {
    // One change at a time per classroom; refusals read what is current. A change to
    // the whole class locks every student's booking, in one order.
    await tx.$queryRaw`
      select id from public.tutoring_enrollments
       where org_id = ${orgId}::uuid
         and (id = ${enrollmentId}::uuid
              or (${changesWholeClass(input.kind)}
                  and status in ('active', 'paused')
                  and classroom_id = (select classroom_id from public.tutoring_enrollments
                                       where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid)))
       order by id for update
    `;
    const { planned, classmates } = await this.planClass(tx, orgId, enrollmentId, input);
    const { preview } = planned;
    if (preview.refusal)
      throw new ConflictException({
        code: preview.refusal,
        message: REFUSALS[preview.refusal],
        conflicts: preview.conflicts,
      });
    await this.applySchedule(tx, accessToken, planned, input);
    if (input.kind === 'tutor' && input.endClassPay)
      await this.endClassPay(tx, planned.context, input.effectiveFrom);
    // The class is on one calendar: its students share the change made above.
    for (const classmate of classmates) {
      classmate.replacements = planned.replacements;
      await this.record(
        tx,
        classmate,
        { ...input, operationKey: classmateKey(input.operationKey, classmate.context) },
        actor,
        { classChangeKey: input.operationKey },
      );
    }
    return this.record(tx, planned, input, actor, facts);
  }

  /** Moves one booking's credit, records its change and tells its family. */
  private async record(
    tx: Tx,
    planned: PlannedChange,
    input: ApplyEnrollmentChangePayload,
    actor: ChangeActor,
    facts: Record<string, unknown>,
  ) {
    const { preview, context } = planned;
    const { orgId, enrollmentId } = context;
    const moved = await this.applyCredit(tx, planned, input, actor);
    const change = await tx.tutoringEnrollmentChange.create({
      data: {
        orgId,
        enrollmentId,
        kind: input.kind,
        effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
        tutorProfileId: input.kind === 'tutor' ? input.tutorProfileId : null,
        subjectId: input.kind === 'subject' ? input.subjectId : null,
        billingFamilyId: input.kind === 'billing_family' ? input.billingFamilyId : null,
        applyNewRate: mayApplyNewRate(input.kind) && !!input.applyNewRate,
        gradeId: input.kind === 'grade' ? input.gradeId! : null,
        agreedHourlyMinor: preview.agreedHourlyMinor ?? null,
        newStartAt: input.kind === 'time' ? new Date(input.newStartAt!) : null,
        newEndAt: input.kind === 'time' ? new Date(input.newEndAt!) : null,
        resumeOn:
          input.kind === 'pause' ? new Date(`${input.resumeOn}T00:00:00.000Z`) : null,
        creditChoice: input.kind === 'withdrawal' ? input.creditChoice : null,
        currency: input.kind === 'billing_currency' ? input.currency! : null,
        releasedCreditMinor: BigInt(preview.releasedCreditMinor),
        releasedLessonCount: planned.released.length,
        slotReleasedOn: preview.slotReleasedOn
          ? new Date(`${preview.slotReleasedOn}T00:00:00.000Z`)
          : null,
        preview: {
          ...preview,
          ...facts,
          history: [],
          pauseKeys: planned.pauseKeys,
          movedCredit: moved,
        } as unknown as Prisma.InputJsonValue,
        reason: input.reason.trim(),
        actorAccountId: actor.id,
        operationKey: input.operationKey,
      },
    });
    if (input.kind === 'withdrawal') {
      await this.withdrawIfDue(tx, context, input.effectiveFrom);
      await noticeEndingOffers(tx, {
        orgId,
        changeId: change.id,
        enrollmentId,
        effectiveFrom: input.effectiveFrom,
        now: new Date(),
      });
    }
    // TASK-015: lessons already evaluated from the effective date are
    // re-evaluated now, so their charge (and any draft bill line) moves to
    // the new family. A day early covers timezones; unchanged lessons
    // write nothing.
    // ADR-035: the class bills in the new currency from now; the database
    // accepts it only with the change just recorded.
    if (input.kind === 'billing_currency')
      await tx.$executeRaw`
        update public.tutoring_enrollments set billing_currency = ${input.currency!}
         where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid
      `;
    if (input.kind === 'billing_family' || input.kind === 'billing_currency')
      await tx.$executeRaw`
        update public.lesson_billing_states
           set next_check_at = now()
         where org_id = ${orgId}::uuid and enrollment_id = ${enrollmentId}::uuid
           and occurrence_key >= ${input.effectiveFrom}::date - interval '1 day'
      `;
    await recordBillingAudit(tx, {
      orgId,
      actorKind: actor.kind,
      actorId: actor.id,
      action: 'enrollment_changed',
      targetId: enrollmentId,
      reason: input.reason.trim(),
      requestSource: REQUEST_SOURCE,
      beforeValues: {
        tutorProfileId: context.tutorProfileId,
        subjectId: context.subjectId,
        billingFamilyId: context.familyId,
        currency: context.currency,
        gradeId: context.gradeId,
      },
      afterValues: {
        changeId: change.id,
        currency: change.currency ?? context.currency,
        kind: input.kind,
        effectiveFrom: input.effectiveFrom,
        tutorProfileId: change.tutorProfileId,
        subjectId: change.subjectId,
        billingFamilyId: change.billingFamilyId,
        applyNewRate: change.applyNewRate,
        gradeId: change.gradeId,
        agreedHourlyMinor: change.agreedHourlyMinor,
        releasedCreditMinor: preview.releasedCreditMinor,
        movedCredit: moved,
        slotReleasedOn: preview.slotReleasedOn,
        creditChoice: change.creditChoice,
        affectedDates: preview.lessons.map((lesson) => lesson.startAt),
      },
    });
    const families =
      input.kind === 'billing_family'
        ? [context.familyId, input.billingFamilyId!]
        : // Recording a grade without a new price changes nothing for the family.
          input.kind === 'grade' && !change.applyNewRate
          ? []
          : [context.familyId];
    for (const familyId of families)
      await enqueueBillingNotice(tx, {
        orgId,
        familyId,
        verb: 'billing.classroom.changed',
        dedupeKey: `billing_notice:classroom_change:${change.id}:${familyId}`,
        amountMinor: null,
        currency: context.currency,
        effectiveFrom: input.effectiveFrom,
        classroomTitle: context.classroomTitle,
        changeKind: input.kind,
      });
    return { changeId: change.id, preview };
  }

  /** Whether a guardian can still leave after the free lessons (ADR-017). */
  async previewIntroductoryGuarantee(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
  ): Promise<IntroductoryGuaranteeVM> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const { context, guarantee: open } = await this.readGuarantee(
      this.prisma,
      orgId,
      familyId,
      enrollmentId,
    );
    return {
      available: Boolean(open),
      availableUntil: open?.paidFrom?.toISOString() ?? null,
      refundMinor: open
        ? await this.releasedPaidFrom(
            this.prisma,
            context,
            localStart(open.effectiveFrom, context.timezone),
          )
        : 0,
      currency: context.currency,
    };
  }

  /**
   * "Not a fit": ends the weekly class and asks for this class's unused paid
   * credit back. Only credit the class releases is requested, never credit held
   * for the family's other classes, and staff approve it like any family refund.
   */
  async useIntroductoryGuarantee(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
    operationKey: string,
  ): Promise<IntroductoryGuaranteeResultVM> {
    const { change, context, preview } = await this.prisma.$transaction(
      async (tx) => {
        const guardianId = await requireGuardianForFamily(tx, {
          authUserId,
          orgId,
          familyId,
        });
        await tx.$queryRaw`
          select id from public.tutoring_enrollments
           where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid for update
        `;
        const replay = await tx.tutoringEnrollmentChange.findUnique({
          where: { orgId_operationKey: { orgId, operationKey } },
        });
        if (replay) {
          if (
            replay.enrollmentId !== enrollmentId ||
            replay.actorAccountId !== guardianId ||
            replay.kind !== 'withdrawal'
          )
            throw new ConflictException('That operation key belongs to another change.');
          return {
            change: { id: replay.id, actorId: guardianId },
            context: await readClassroomContext(tx, orgId, enrollmentId, familyId),
            preview: replay.preview as unknown as GuaranteePreview,
          };
        }
        const { context, guarantee } = await this.readGuarantee(
          tx,
          orgId,
          familyId,
          enrollmentId,
        );
        if (!guarantee)
          throw new ConflictException({
            code: 'guarantee_closed',
            message:
              'This can be used after the free lesson and before the first paid lesson. Contact the academy for help.',
          });
        // Read before the release moves this credit back to the shared balance.
        const guaranteeRefundMinor = await this.releasedPaidFrom(
          tx,
          context,
          localStart(guarantee.effectiveFrom, context.timezone),
        );
        const { changeId, preview } = await this.commit(
          tx,
          orgId,
          enrollmentId,
          {
            kind: 'withdrawal',
            effectiveFrom: guarantee.effectiveFrom,
            creditChoice: 'refund',
            reason: GUARANTEE_REASON,
            operationKey,
          },
          '',
          { kind: 'guardian', id: guardianId },
          { guaranteeRefundMinor },
        );
        // Nothing is left to teach, so the learner can book another tutor now
        // even when the class ends from tomorrow.
        await tx.$executeRaw`
          update public.tutoring_enrollments set status = 'withdrawn'
           where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid
        `;
        return {
          change: { id: changeId, actorId: guardianId },
          context,
          preview: { ...preview, guaranteeRefundMinor },
        };
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
    await this.reconcileReminders(orgId, preview, 'withdrawal');
    const refundMinor = preview.guaranteeRefundMinor;
    return {
      refundMinor,
      currency: context.currency,
      refundRequested: await this.requestGuaranteeRefund(authUserId, orgId, familyId, {
        ...change,
        currency: context.currency,
        refundMinor,
      }),
    };
  }

  private async readGuarantee(
    db: Tx | PrismaService,
    orgId: string,
    familyId: string,
    enrollmentId: string,
  ) {
    const context = await readClassroomContext(db, orgId, enrollmentId, familyId);
    const closed = { context, guarantee: null };
    if (context.status !== 'active') return closed;
    const [row] = await db.$queryRaw<Array<{ lessons: BookingLessonVM[] | null }>>`
      select quote -> 'lessons' as lessons from public.tutoring_enrollments
       where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid
    `;
    const freeKeys = introductoryLessonKeys(row?.lessons ?? []);
    if (!freeKeys.length) return closed;
    const now = this.now();
    const lessons = await this.listOccurrences(
      orgId,
      context.scheduleIds,
      // A lesson can have been moved up to two weeks earlier.
      new Date(Math.min(...freeKeys) - 15 * DAY_MS),
      new Date(now.getTime() + PREVIEW_WEEKS * 7 * DAY_MS),
    );
    return {
      context,
      guarantee: introductoryGuarantee({
        freeKeys,
        lessons,
        now,
        timezone: context.timezone,
      }),
    };
  }

  /** Asks once per change; a retry after a failed request finishes it. */
  private async requestGuaranteeRefund(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: { id: string; actorId: string; currency: string; refundMinor: number },
  ) {
    if (input.refundMinor <= 0) return false;
    const action = 'introductory_guarantee_refund_requested';
    const done = await this.prisma.auditEvent.findFirst({
      where: { orgId, action: billingAction(action), targetId: input.id },
      select: { id: true },
    });
    if (done) return true;
    try {
      const refund = await this.refunds.requestByGuardian(authUserId, orgId, familyId, {
        currency: input.currency,
        amountMinor: input.refundMinor,
        reason: GUARANTEE_REASON,
      });
      await recordBillingAudit(this.prisma, {
        orgId,
        actorKind: 'guardian',
        actorId: input.actorId,
        action,
        targetId: input.id,
        reason: GUARANTEE_REASON,
        requestSource: REQUEST_SOURCE,
        beforeValues: {},
        afterValues: {
          refundRequestId: (refund as { id?: string }).id ?? null,
          amountMinor: input.refundMinor,
        },
      });
      return true;
    } catch (error) {
      // The class has ended and the credit is the family's; Billing can retry.
      this.logger.error(
        `Guarantee refund not requested for change ${input.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  /**
   * ADR-035 phase 3a-2: staff moved the family to another billing currency,
   * inside the caller's transaction. Every class the family pays for today
   * (active or paused) gets a dated `billing_currency` change from today in
   * its billing timezone: credit reserved for lessons from then goes back to
   * the old currency's balance, and those lessons are priced again and
   * charged in the new currency. A class that cannot be priced in it stops
   * the whole move. Returns the classes moved.
   */
  async moveFamilyToCurrency(
    tx: Tx,
    input: {
      orgId: string;
      familyId: string;
      currency: string;
      reason: string;
      staffId: string;
      /** Unique per move, such as the new currency row's id. */
      operationKey: string;
    },
  ): Promise<string[]> {
    const candidates = await tx.$queryRaw<Array<{ id: string }>>`
      select enrollment.id from public.tutoring_enrollments enrollment
       where enrollment.org_id = ${input.orgId}::uuid
         and enrollment.status in ('active', 'paused')
         and enrollment.classroom_id is not null
         and enrollment.billing_currency <> ${input.currency}
         and (enrollment.billing_family_id = ${input.familyId}::uuid
              or exists (
                select 1 from public.tutoring_enrollment_changes change
                 where change.org_id = enrollment.org_id
                   and change.enrollment_id = enrollment.id
                   and change.kind = 'billing_family'
                   and change.billing_family_id = ${input.familyId}::uuid))
       order by enrollment.created_at, enrollment.id
    `;
    const moved: string[] = [];
    for (const { id } of candidates) {
      const context = await readClassroomContext(tx, input.orgId, id);
      const today = localDateOf(this.now(), context.timezone);
      const changes = (await readEnrollmentChanges(tx, input.orgId, [id])).get(id) ?? [];
      const terms = enrollmentTermsOn(
        {
          tutorProfileId: context.tutorProfileId,
          subjectId: context.subjectId,
          billingFamilyId: context.familyId,
          currency: context.bookedCurrency,
          gradeId: context.gradeId,
          agreedHourlyMinor: context.agreedHourlyMinor,
        },
        changes,
        today,
      );
      // Only classes this family pays for from today.
      if (terms.billingFamilyId !== input.familyId) continue;
      await this.commit(
        tx,
        input.orgId,
        id,
        {
          kind: 'billing_currency',
          effectiveFrom: today,
          currency: input.currency,
          reason: input.reason,
          operationKey: `${input.operationKey}:${id}`,
        },
        '',
        { kind: 'staff', id: input.staffId },
      );
      moved.push(id);
    }
    return moved;
  }

  /** Today's date in the classroom's timezone, for changes that start now. */
  async classroomToday(orgId: string, enrollmentId: string) {
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    return localDateOf(this.now(), context.timezone);
  }

  // ─── Planning ─────────────────────────────────────────────────────────────

  /**
   * One booking's change with its classmates' (ADR-042 §4): a new tutor, time or
   * subject is the whole class's, so each student's booking is planned, and one that
   * can't change stops them all. Pausing, leaving and paying are one student's own.
   */
  private async planClass(
    db: Tx | PrismaService,
    orgId: string,
    enrollmentId: string,
    input: EnrollmentChangeInput,
  ): Promise<{ planned: PlannedChange; classmates: PlannedChange[] }> {
    const planned = await this.plan(db, orgId, enrollmentId, input);
    if (planned.preview.refusal === 'schedule_conflict' || !planned.preview.refusal) {
      const classmates: PlannedChange[] = [];
      if (changesWholeClass(input.kind))
        for (const { enrollmentId: id } of await readClassmateContexts(
          db,
          planned.context,
        )) {
          const classmate = await this.plan(db, orgId, id, input, { asClassmate: true });
          // Already the tutor or subject on that date: nothing to record for them.
          if (classmate.preview.refusal !== 'no_change') classmates.push(classmate);
        }
      const { preview } = planned;
      if (classmates.length) preview.students = classmates.length + 1;
      for (const { preview: other } of classmates) {
        preview.refusal ??= other.refusal;
        preview.conflicts = [
          ...preview.conflicts,
          ...other.conflicts.filter(
            (conflict) => !preview.conflicts.some((c) => c.startAt === conflict.startAt),
          ),
        ];
      }
      return { planned, classmates };
    }
    return { planned, classmates: [] };
  }

  private async plan(
    db: Tx | PrismaService,
    orgId: string,
    enrollmentId: string,
    input: EnrollmentChangeInput,
    options: { asClassmate?: boolean } = {},
  ): Promise<PlannedChange> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom))
      throw new BadRequestException('Give the effective date as YYYY-MM-DD.');
    const context = await readClassroomContext(db, orgId, enrollmentId);
    const tz = context.timezone;
    const today = localDateOf(this.now(), tz);
    const from = localStart(input.effectiveFrom, tz);
    const changes =
      (await readEnrollmentChanges(db, orgId, [enrollmentId])).get(enrollmentId) ?? [];
    const terms = enrollmentTermsOn(
      {
        tutorProfileId: context.tutorProfileId,
        subjectId: context.subjectId,
        billingFamilyId: context.familyId,
        currency: context.bookedCurrency,
        gradeId: context.gradeId,
        agreedHourlyMinor: context.agreedHourlyMinor,
      },
      changes,
      input.effectiveFrom,
    );
    const current = {
      tutorProfileId: terms.tutorProfileId,
      subjectId: terms.subjectId,
      familyId: terms.billingFamilyId,
      currency: terms.currency,
      gradeId: terms.gradeId,
    };
    const scheduleTimezone = await this.scheduleTimezone(db, context);
    const newStartLocalDate =
      input.kind === 'time' && input.newStartAt
        ? localDateOf(new Date(input.newStartAt), tz)
        : null;
    const eligibleFamilyIds =
      input.kind === 'billing_family'
        ? (
            await readStaffBookingLearnerContext(db, {
              orgId,
              learnerProfileId: context.learnerProfileId,
            }).catch(() => ({ billingFamilyIds: [] as string[] }))
          ).billingFamilyIds
        : undefined;
    let refusal = enrollmentChangeRefusal({
      change: input,
      today,
      // A paused student stays in the class, so the class's change reaches them too.
      status: options.asClassmate ? 'active' : context.status,
      current,
      eligibleFamilyIds,
      newStartLocalDate,
    });

    // The lessons the change reaches.
    let pauseKeys: string[] = [];
    let until = new Date(from.getTime() + PREVIEW_WEEKS * 7 * DAY_MS);
    if (input.kind === 'pause' && input.resumeOn) until = localStart(input.resumeOn, tz);
    let affected = refusal
      ? []
      : await this.listOccurrences(orgId, context.scheduleIds, from, until);
    if (input.kind === 'resume' && !refusal) {
      // The paused lessons from the resume date are put back.
      const pause = await this.latestPause(db, orgId, enrollmentId, input.effectiveFrom);
      if (!pause) refusal = 'not_paused';
      pauseKeys = (pause?.pauseKeys ?? []).filter(
        (key) => Date.parse(key) >= from.getTime(),
      );
      affected = (pause?.lessons ?? [])
        .filter((lesson) => pauseKeys.includes(lesson.occurrenceKey))
        .map((lesson) => ({
          scheduleId: lesson.scheduleId ?? context.scheduleIds[0]!,
          occurrenceKey: new Date(lesson.occurrenceKey),
          startAt: new Date(lesson.startAt),
          endAt: new Date(lesson.endAt ?? lesson.startAt),
        }));
    }
    if (input.kind === 'pause')
      pauseKeys = affected.map((o) => o.occurrenceKey.toISOString());
    if (
      !refusal &&
      !affected.length &&
      input.kind !== 'billing_family' &&
      input.kind !== 'billing_currency' &&
      input.kind !== 'subject' &&
      input.kind !== 'grade'
    )
      refusal = 'no_lessons_affected';

    const replacements =
      input.kind === 'time' && !refusal
        ? newTimeLessons(input, scheduleTimezone, from, until)
        : [];

    // Credit that comes off lessons from the date (lesson credit only).
    const releasing =
      input.kind === 'time' ||
      input.kind === 'pause' ||
      input.kind === 'withdrawal' ||
      input.kind === 'billing_family' ||
      input.kind === 'billing_currency';
    const allReserved = releasing
      ? await readReservationsFrom(db, context, context.billingAccountId, from)
      : [];
    const released =
      input.kind === 'pause'
        ? allReserved.filter((row) => pauseKeys.includes(row.occurrenceKey.toISOString()))
        : allReserved;
    const reservedOf = new Map(
      allReserved.map((row) => [row.occurrenceKey.getTime(), row.reservedMinor]),
    );

    // Recheck the replacement lessons against everything else the people have.
    let conflicts: Array<{ startAt: string; endAt: string }> = [];
    if (
      !refusal &&
      (input.kind === 'tutor' ||
        input.kind === 'time' ||
        // A group class went on while they were away: its lessons are already there.
        (input.kind === 'resume' && !context.group))
    ) {
      const proposed = (input.kind === 'time' ? replacements : affected).map(
        (lesson) => ({
          startAt: lesson.startAt.toISOString(),
          endAt: lesson.endAt.toISOString(),
        }),
      );
      conflicts = await findOccupancyConflicts(db as PrismaService, {
        orgId,
        tutorProfileId:
          input.kind === 'tutor' ? input.tutorProfileId! : current.tutorProfileId,
        learnerProfileId: context.learnerProfileId,
        classroomScheduleIds: context.scheduleIds,
        proposed,
      });
      if (conflicts.length) refusal = 'schedule_conflict';
    }

    // Who teaches what to whom from the date, and what the family then agrees to pay.
    const next = {
      tutorProfileId:
        input.kind === 'tutor' ? input.tutorProfileId! : terms.tutorProfileId,
      subjectId: input.kind === 'subject' ? input.subjectId! : terms.subjectId,
      gradeId: input.kind === 'grade' ? input.gradeId! : terms.gradeId,
      currency: input.kind === 'billing_currency' ? input.currency! : terms.currency,
    };
    let agreedHourlyMinor: number | null = null;

    // Prices before and after, for tutor, subject, grade and currency changes.
    const prices = new Map<number, { current: number | null; next: number | null }>();
    if (!refusal && (mayApplyNewRate(input.kind) || input.kind === 'billing_currency')) {
      const basis = await this.pricingBasis(db, context);
      // ADR-043 §6: without the amount set for this class, when that ends with the change.
      const newPrices = input.endClassPay
        ? withoutClassPay(db.tutoringPricingSetting)
        : db.tutoringPricingSetting;
      try {
        if (input.applyNewRate || input.kind === 'billing_currency')
          agreedHourlyMinor = await this.newAgreedPrice(db, context, {
            ...next,
            baseMinutes: basis.baseMinutes,
            lesson: affected[0],
            effectiveFrom: input.effectiveFrom,
          });
        for (const lesson of affected.slice(0, PREVIEW_WEEKS)) {
          const billingDate = localDateOf(lesson.startAt, tz);
          const minutes = Math.round(
            (lesson.endAt.getTime() - lesson.startAt.getTime()) / 60_000,
          );
          const price = async (
            tutorProfileId: string,
            subjectId: string,
            repriced: boolean,
            currency = context.currency,
          ) =>
            priceEnrolledLesson(repriced ? newPrices : db.tutoringPricingSetting, {
              ...(await this.familyPricingAndPay(db, {
                orgId,
                currency,
                tutorProfileId,
                billingDate,
              })),
              orgId,
              currency,
              subjectId,
              // The new price isn't agreed until the change is made.
              gradeId: repriced ? next.gradeId : terms.pricingGradeId,
              agreedHourlyMinor: repriced ? null : terms.agreedHourlyMinor,
              tutorProfileId,
              classroomId: context.classroomId,
              // A rate staff applied earlier, or a currency change, already
              // replaced the booking quote from its date.
              pricedAt: repriced ? this.now() : (terms.repricedAt ?? basis.pricedAt),
              baseMinutes: basis.baseMinutes,
              quotePricing:
                repriced || terms.repricedAt ? undefined : basis.quote.pricing,
              startAt: lesson.occurrenceKey,
              billingDate,
              scheduledMinutes: minutes,
              now: this.now(),
              student: await studentPricingOn(db, {
                orgId,
                classroomId: context.classroomId,
                enrollmentId,
                learnerProfileId: context.learnerProfileId,
                billingDate,
              }),
            }).then((result) =>
              // A currency change shows what the family pays, as booking quotes do.
              input.kind === 'billing_currency'
                ? familyPayableMinor(result.snapshot)
                : result.snapshot.familySubtotalMinor,
            );
          const before = await price(
            terms.pricingTutorProfileId,
            terms.pricingSubjectId,
            false,
          );
          const after =
            input.kind === 'billing_currency'
              ? await price(next.tutorProfileId, next.subjectId, true, next.currency)
              : input.applyNewRate
                ? await price(next.tutorProfileId, next.subjectId, true)
                : before;
          prices.set(lesson.occurrenceKey.getTime(), { current: before, next: after });
        }
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        refusal = 'no_rate';
      }
    }

    const releasedCreditMinor = released.reduce((sum, row) => sum + row.reservedMinor, 0);
    let refundableCreditMinor = 0;
    if (input.kind === 'withdrawal' && context.billingAccountId) {
      const balances = await readBalances(db, context.billingAccountId);
      const releasedPaid = await this.releasedPaidFrom(db, context, from);
      refundableCreditMinor = balances.paid_available + releasedPaid;
    }

    const lessons: EnrollmentChangeLessonVM[] = affected.map((lesson, index) => {
      const price = prices.get(lesson.occurrenceKey.getTime());
      const newStart =
        input.kind === 'time'
          ? (replacements[index]?.startAt ?? null)
          : input.kind === 'pause' || input.kind === 'withdrawal'
            ? null
            : lesson.startAt;
      return {
        occurrenceKey: lesson.occurrenceKey.toISOString(),
        startAt: lesson.startAt.toISOString(),
        newStartAt: newStart ? newStart.toISOString() : null,
        currentPriceMinor: price?.current ?? null,
        newPriceMinor: price?.next ?? null,
        reservedMinor: reservedOf.get(lesson.occurrenceKey.getTime()) ?? 0,
        // Kept for resume, which needs the schedule and times of each paused lesson.
        ...({
          scheduleId: lesson.scheduleId,
          endAt: lesson.endAt.toISOString(),
        } as object),
      };
    });

    return {
      context,
      affected,
      replacements,
      released,
      scheduleTimezone,
      pauseKeys,
      preview: {
        enrollmentId,
        classroomTitle: context.classroomTitle,
        currency: context.currency,
        kind: input.kind,
        effectiveFrom: input.effectiveFrom,
        ...(input.kind === 'billing_currency' && input.currency
          ? { newCurrency: input.currency }
          : {}),
        ...(input.kind === 'tutor'
          ? { classPay: await this.classPayOn(db, context, input.effectiveFrom) }
          : {}),
        ...(agreedHourlyMinor ? { agreedHourlyMinor } : {}),
        lessons,
        releasedCreditMinor,
        refundableCreditMinor,
        slotReleasedOn:
          input.kind === 'withdrawal' && !context.group ? input.effectiveFrom : null,
        conflicts,
        refusal,
        history: db === this.prisma ? await this.history(orgId, enrollmentId) : [],
      },
    };
  }

  /** ADR-043 §5: the family's hourly price from a change that applies new rates. */
  private async newAgreedPrice(
    db: Tx | PrismaService,
    context: ClassroomContext,
    next: {
      tutorProfileId: string;
      subjectId: string;
      gradeId: string | null;
      currency: string;
      baseMinutes?: number;
      lesson?: { startAt: Date; endAt: Date };
      effectiveFrom: string;
    },
  ) {
    const lessonMinutes = next.lesson
      ? Math.round((next.lesson.endAt.getTime() - next.lesson.startAt.getTime()) / 60_000)
      : (next.baseMinutes ?? 60);
    const usual = await readUsualPrice(db, {
      orgId: context.orgId,
      currency: next.currency,
      subjectId: next.subjectId,
      tutorProfileId: next.tutorProfileId,
      gradeId: next.gradeId,
      baseMinutes: next.baseMinutes ?? lessonMinutes,
      lessonMinutes,
      date: next.effectiveFrom,
      now: this.now(),
    });
    return agreedHourlyOf(usual?.snapshot, { group: context.group });
  }

  /** What staff set for the class to pay its tutor on a date; null for their usual rate. */
  private async classPayOn(
    db: Tx | PrismaService,
    context: ClassroomContext,
    date: string,
  ) {
    const row = await db.tutoringPricingSetting.findFirst({
      where: {
        orgId: context.orgId,
        kind: 'classroom_rate',
        classroomId: context.classroomId,
        effectiveFrom: { lte: new Date(`${date}T00:00:00.000Z`) },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      select: { amount: true, currency: true },
    });
    return row?.amount ? { amountMinor: row.amount, currency: row.currency } : null;
  }

  /** Ends every amount set for the class's tutor, for the class and for one student. */
  private async endClassPay(tx: Tx, context: ClassroomContext, date: string) {
    const effectiveFrom = new Date(`${date}T00:00:00.000Z`);
    const rows = await tx.tutoringPricingSetting.findMany({
      where: {
        orgId: context.orgId,
        kind: 'classroom_rate',
        classroomId: context.classroomId,
        amount: { gt: 0 },
      },
      distinct: ['currency', 'learnerProfileId'],
      select: { currency: true, learnerProfileId: true },
    });
    if (rows.length)
      await tx.tutoringPricingSetting.createMany({
        data: rows.map((row) => ({
          ...row,
          orgId: context.orgId,
          kind: 'classroom_rate',
          classroomId: context.classroomId,
          amount: 0,
          effectiveFrom,
        })),
      });
  }

  /** ADR-035: a family currency reads academy settings, and pays a tutor in the academy's. */
  private async familyPricingAndPay(
    db: Tx | PrismaService,
    input: {
      orgId: string;
      currency: string;
      tutorProfileId: string;
      billingDate: string;
    },
  ) {
    const familyPricing = await familyPricingForBooked(db, {
      orgId: input.orgId,
      currency: input.currency,
      lessonDates: [input.billingDate],
      now: this.now(),
    });
    const pay = await payOn(db, {
      orgId: input.orgId,
      tutorProfileId: input.tutorProfileId,
      billingCurrency: input.currency,
      academyCurrency: familyPricing.academy?.currency,
      lessonDate: input.billingDate,
      now: this.now(),
    });
    return { familyPricing, pay };
  }

  // ─── Applying ─────────────────────────────────────────────────────────────

  private async applySchedule(
    tx: Tx,
    accessToken: string,
    planned: PlannedChange,
    input: ApplyEnrollmentChangePayload,
  ) {
    const { context, affected } = planned;
    const reason = input.reason.trim();
    // A group class goes on for the others while one student is away or has left
    // (ADR-042 §4); their billing stops by date.
    if (context.group && AWAY_KINDS.has(input.kind)) return;
    switch (input.kind) {
      case 'tutor':
      case 'time': {
        const first = affected[0]!;
        const newStartAt =
          input.kind === 'time' ? new Date(input.newStartAt!) : first.startAt;
        const newEndAt = input.kind === 'time' ? new Date(input.newEndAt!) : first.endAt;
        const split = await this.schedules.splitRecurringSeries(
          accessToken,
          {
            orgId: context.orgId,
            scheduleId: first.scheduleId,
            occurrenceKey: first.occurrenceKey.toISOString(),
            newStartAt: newStartAt.toISOString(),
            newEndAt: newEndAt.toISOString(),
            timezone: null,
            byWeekday: [weekdayOf(localDateOf(newStartAt, planned.scheduleTimezone))],
            reason,
            suppressNotifications: false,
            // Later one-off moves and cancellations belonged to the old pattern;
            // the preview lists every lesson from the date.
            confirmDropFutureOverrides: true,
          },
          { forEnrollmentChange: true },
        );
        if (!('newScheduleId' in split))
          throw new ConflictException('The schedule could not be split; try again.');
        if (input.kind === 'tutor')
          await tx.$executeRaw`
            update public.class_schedule_participants
               set profile_id = ${input.tutorProfileId}::uuid, updated_at = now()
             where org_id = ${context.orgId}::uuid
               and schedule_id = ${split.newScheduleId}::uuid
               and profile_id = ${context.tutorProfileId}::uuid
          `;
        if (input.kind === 'time') {
          // The new series' lessons, keyed as billing keys them.
          planned.replacements = (
            await this.listOccurrences(
              context.orgId,
              [split.newScheduleId],
              localStart(input.effectiveFrom, context.timezone),
              new Date(
                localStart(input.effectiveFrom, context.timezone).getTime() +
                  PREVIEW_WEEKS * 7 * DAY_MS,
              ),
            )
          ).map((occurrence) => ({
            startAt: occurrence.occurrenceKey,
            endAt: occurrence.endAt,
          }));
        }
        return;
      }
      case 'pause':
        for (const lesson of affected)
          await this.schedules.cancelScheduleSession(accessToken, {
            orgId: context.orgId,
            scheduleId: lesson.scheduleId,
            occurrenceKey: lesson.occurrenceKey.toISOString(),
            reason,
            suppressNotifications: false,
          });
        return;
      case 'resume':
        for (const lesson of affected)
          await this.schedules.rescheduleScheduleSession(accessToken, {
            orgId: context.orgId,
            scheduleId: lesson.scheduleId,
            occurrenceKey: lesson.occurrenceKey.toISOString(),
            startAt: lesson.startAt.toISOString(),
            endAt: lesson.endAt.toISOString(),
            timezone: null,
            reason,
            suppressNotifications: false,
            scope: 'occurrence',
            byWeekday: null,
            confirmDropFutureOverrides: false,
          });
        return;
      case 'withdrawal': {
        // The series ends the day before; the weekly slot is free from the date.
        const until = new Date(
          localStart(input.effectiveFrom, context.timezone).getTime() - 60_000,
        );
        await tx.$executeRaw`
          update public.class_schedule_recurrence
             set until = ${until}::timestamptz, updated_at = now()
           where org_id = ${context.orgId}::uuid
             and schedule_id = any(${context.scheduleIds}::uuid[])
             and deleted_at is null
             and (until is null or until > ${until}::timestamptz)
        `;
        return;
      }
      case 'subject':
      case 'grade':
      case 'billing_family':
      case 'billing_currency':
        return;
    }
  }

  /**
   * Releases lesson credit from the date (no Stripe refund) and, for a time
   * change, reserves it again on the new lessons. Returns what was moved.
   */
  private async applyCredit(
    tx: Tx,
    planned: PlannedChange,
    input: ApplyEnrollmentChangePayload,
    actor: ChangeActor,
  ) {
    const { context, released } = planned;
    if (!context.billingAccountId || !released.length) return 0;
    await tx.$queryRaw`
      select id from public.family_billing_accounts
       where org_id = ${context.orgId}::uuid and id = ${context.billingAccountId}::uuid for update
    `;
    const lesson = (occurrenceKey: Date) => ({
      enrollmentId: context.enrollmentId,
      occurrenceKey,
      learnerProfileId: context.learnerProfileId,
      classroomId: context.classroomId,
    });
    for (const row of released)
      await postLedgerOperation(tx, {
        orgId: context.orgId,
        billingAccountId: context.billingAccountId,
        operationKey: `${input.operationKey}:release:${row.occurrenceKey.toISOString()}`,
        operation: { type: 'release' },
        lesson: lesson(row.occurrenceKey),
        actor,
        reason: `Classroom ${input.kind.replace('_', ' ')} change from ${input.effectiveFrom}`,
        requestSource: REQUEST_SOURCE,
      });
    if (input.kind !== 'time') return 0;
    // The account may have been created by the release above; it exists now.
    await ensureBillingAccount(tx, {
      orgId: context.orgId,
      familyId: context.familyId,
      currency: context.currency,
    });
    const moves = planReservationMoves(
      released,
      planned.replacements.map((replacement) => ({ occurrenceKey: replacement.startAt })),
    );
    for (const move of moves)
      await postLedgerOperation(tx, {
        orgId: context.orgId,
        billingAccountId: context.billingAccountId,
        operationKey: `${input.operationKey}:reserve:${move.occurrenceKey.toISOString()}`,
        operation: { type: 'reservation', amountMinor: move.amountMinor },
        lesson: lesson(move.occurrenceKey),
        actor,
        reason: `Lesson moved to its new time from ${input.effectiveFrom}`,
        requestSource: REQUEST_SOURCE,
      });
    return moves.reduce((sum, move) => sum + move.amountMinor, 0);
  }

  /** A withdrawal that starts today or earlier ends the classroom now. */
  private async withdrawIfDue(tx: Tx, context: ClassroomContext, effectiveFrom: string) {
    if (effectiveFrom > localDateOf(this.now(), context.timezone)) return;
    await tx.$executeRaw`
      update public.tutoring_enrollments set status = 'withdrawn'
       where org_id = ${context.orgId}::uuid and id = ${context.enrollmentId}::uuid
    `;
  }

  /**
   * Withdrawal with a refund: once the credit is released, unused paid credit
   * is refunded through the staff refund flow (TASK-012), which approves and
   * sends it. Done once per change; a retried apply finishes a missed refund.
   */
  private async refundAfter(authUserId: string, orgId: string, changeId: string) {
    const change = await this.prisma.tutoringEnrollmentChange.findUnique({
      where: { id: changeId },
    });
    if (!change || change.kind !== 'withdrawal' || change.creditChoice !== 'refund')
      return null;
    const done = await this.prisma.auditEvent.findFirst({
      where: {
        orgId,
        action: billingAction('enrollment_withdrawal_refunded'),
        targetId: changeId,
      },
      select: { afterValues: true },
    });
    if (done)
      return (done.afterValues as { refundRequestId?: string }).refundRequestId ?? null;
    const context = await readClassroomContext(this.prisma, orgId, change.enrollmentId);
    if (!context.billingAccountId) return null;
    const balances = await readBalances(this.prisma, context.billingAccountId);
    if (balances.paid_available <= 0) return null;
    try {
      const refund = await this.refunds.refundByStaff(authUserId, orgId, {
        familyId: context.familyId,
        currency: context.currency,
        amountMinor: balances.paid_available,
        reason: `Withdrawal: ${change.reason}`,
      });
      const refundRequestId =
        (refund as { id?: string; requestId?: string }).id ??
        (refund as { requestId?: string }).requestId ??
        null;
      await recordBillingAudit(this.prisma, {
        orgId,
        actorKind: 'staff',
        actorId: change.actorAccountId,
        action: 'enrollment_withdrawal_refunded',
        targetId: changeId,
        reason: change.reason,
        requestSource: REQUEST_SOURCE,
        beforeValues: {},
        afterValues: { refundRequestId, amountMinor: balances.paid_available },
      });
      return refundRequestId;
    } catch (error) {
      // The withdrawal stands; staff see the credit in Refunds and can retry.
      this.logger.error(
        `Withdrawal refund not started for change ${changeId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private async reconcileReminders(
    orgId: string,
    preview: EnrollmentChangePreviewVM,
    kind: EnrollmentChangeKind,
  ) {
    if (kind !== 'withdrawal') return;
    const [row] = await this.prisma.$queryRaw<Array<{ classroomId: string }>>`
      select classroom_id as "classroomId" from public.tutoring_enrollments
       where org_id = ${orgId}::uuid and id = ${preview.enrollmentId}::uuid
    `;
    if (!row?.classroomId) return;
    try {
      await this.reminders.reconcileAllSchedulesForLearningSpace(orgId, row.classroomId);
    } catch (error) {
      // The schedule-change trigger queues a reconcile as the fallback.
      this.logger.warn(
        `Reminder reconcile after withdrawal failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // ─── Reads ────────────────────────────────────────────────────────────────

  private async history(
    orgId: string,
    enrollmentId: string,
  ): Promise<EnrollmentChangeHistoryVM[]> {
    const rows = await this.prisma.tutoringEnrollmentChange.findMany({
      where: { orgId, enrollmentId },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((row) => ({
      changeId: row.id,
      kind: row.kind as EnrollmentChangeKind,
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      reason: row.reason,
      releasedCreditMinor: Number(row.releasedCreditMinor),
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private async latestPause(
    db: Tx | PrismaService,
    orgId: string,
    enrollmentId: string,
    resumeFrom: string,
  ) {
    const [row] = await db.$queryRaw<Array<{ preview: Record<string, unknown> }>>`
      select preview from public.tutoring_enrollment_changes
       where org_id = ${orgId}::uuid and enrollment_id = ${enrollmentId}::uuid
         and kind = 'pause' and resume_on > ${resumeFrom}::date
       order by created_at desc limit 1
    `;
    if (!row) return null;
    const preview = row.preview as {
      pauseKeys?: string[];
      lessons?: Array<{
        occurrenceKey: string;
        startAt: string;
        endAt?: string;
        scheduleId?: string;
      }>;
    };
    // Lessons already resumed are not resumed twice.
    const resumed = await db.$queryRaw<Array<{ preview: { pauseKeys?: string[] } }>>`
      select preview from public.tutoring_enrollment_changes
       where org_id = ${orgId}::uuid and enrollment_id = ${enrollmentId}::uuid and kind = 'resume'
    `;
    const done = new Set(resumed.flatMap((change) => change.preview.pauseKeys ?? []));
    return {
      pauseKeys: (preview.pauseKeys ?? []).filter((key) => !done.has(key)),
      lessons: preview.lessons ?? [],
    };
  }

  private async pricingBasis(db: Tx | PrismaService, context: ClassroomContext) {
    const [row] = await db.$queryRaw<PricingBasis[]>`
      select date_trunc('milliseconds', hold.created_at) + interval '1 millisecond' as "pricedAt",
             (enrollment.policy_snapshot ->> 'baseMinutes')::int as "baseMinutes",
             enrollment.quote
        from public.tutoring_enrollments enrollment
        join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
       where enrollment.org_id = ${context.orgId}::uuid and enrollment.id = ${context.enrollmentId}::uuid
    `;
    return {
      pricedAt: row!.pricedAt,
      baseMinutes: row!.baseMinutes ?? undefined,
      quote: row!.quote ?? {},
    };
  }

  private async releasedPaidFrom(
    db: Tx | PrismaService,
    context: ClassroomContext,
    from: Date,
  ) {
    if (!context.billingAccountId) return 0;
    const [row] = await db.$queryRaw<Array<{ paid: bigint | null }>>`
      select sum(line.amount)::bigint as paid
        from public.billing_ledger_postings posting
        join public.billing_ledger_lines line on line.posting_id = posting.id
       where posting.org_id = ${context.orgId}::uuid
         and posting.billing_account_id = ${context.billingAccountId}::uuid
         and posting.enrollment_id = ${context.enrollmentId}::uuid
         and posting.occurrence_key >= ${from}::timestamptz
         and line.bucket = 'paid_reserved'
    `;
    return Math.max(Number(row?.paid ?? 0), 0);
  }

  private async scheduleTimezone(db: Tx | PrismaService, context: ClassroomContext) {
    if (!context.scheduleIds.length) return context.timezone;
    const [row] = await db.$queryRaw<Array<{ timezone: string | null }>>`
      select coalesce(recurrence.timezone, schedule.timezone) as timezone
        from public.class_schedules schedule
        left join public.class_schedule_recurrence recurrence
          on recurrence.org_id = schedule.org_id and recurrence.schedule_id = schedule.id
         and recurrence.deleted_at is null
       where schedule.org_id = ${context.orgId}::uuid
         and schedule.id = ${context.scheduleIds[context.scheduleIds.length - 1]}::uuid
    `;
    return row?.timezone ?? context.timezone;
  }
}

/** Midnight at the start of a local date in the billing timezone. */
function localStart(date: string, timezone: string) {
  const iso = toUtcFromLocal(date, '00:00', timezone);
  if (!iso) throw new BadRequestException('Invalid date or billing timezone');
  return new Date(iso);
}

/** The weekly lessons of a new time between two instants, through the shared expander. */
function newTimeLessons(
  input: EnrollmentChangeInput,
  scheduleTimezone: string,
  from: Date,
  to: Date,
) {
  const startAt = new Date(input.newStartAt!);
  const schedule = proposedSchedule({
    id: 'proposed-time-change',
    orgId: 'proposed',
    startAt: startAt.toISOString(),
    endAt: new Date(input.newEndAt!).toISOString(),
    timezone: scheduleTimezone,
    recurrence: {
      frequency: 'weekly',
      timezone: scheduleTimezone,
      byday: [weekdayOf(localDateOf(startAt, scheduleTimezone))],
    },
  });
  return expandRecurringEvents([schedule], from, to, 'UTC')
    .filter((event) => event.status !== 'cancelled')
    .map((event) => ({ startAt: new Date(event.startAt), endAt: new Date(event.endAt) }));
}

const REFUSALS: Record<NonNullable<EnrollmentChangePreviewVM['refusal']>, string> = {
  effective_date_past: 'A change cannot start before today.',
  classroom_not_active: 'Only an active weekly classroom can change.',
  no_change: 'The classroom already has that on that date.',
  missing_detail: 'Fill in the details this change needs.',
  schedule_conflict: 'The tutor or learner is busy at some of the new times.',
  no_lessons_affected: 'No lessons fall on or after that date.',
  not_paused: 'This classroom has no pause to end.',
  no_rate: 'There is no rate for that tutor or subject yet.',
};
