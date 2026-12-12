import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { getLocalDate, toUtcFromLocal } from '@iconicedu/utils';
import type {
  PaymentOptionChangeVM,
  PaymentOptionSwitchPreviewVM,
  SwitchPaymentOptionPayload,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { enqueueBillingNotice } from './billing-notice-event';
import { postLedgerOperation } from './credit-ledger.repository';
import {
  defaultSwitchDate,
  paymentOptionOn,
  readPaymentOptionChanges,
  switchRefusal,
} from './payment-option-schedule';
import { requireBillingStaff } from './require-billing-staff';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, '$queryRaw'>;

interface SwitchContext {
  enrollmentId: string;
  orgId: string;
  familyId: string;
  learnerProfileId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  status: string;
  booked: TutoringPaymentOption;
  currency: string;
  timezone: string;
  billingAccountId: string | null;
}

interface Reservation {
  occurrenceKey: Date;
  reservedMinor: number;
}

const REQUEST_SOURCE = 'billing-api';

/**
 * TASK-010: staff switch a booked classroom between lesson credit and
 * pay-after from a date, defaulting to the next 1st.
 *
 * - **Credit to pay-after.** Credit reserved for lessons on or after the date
 *   returns to the family's available credit, which the next lessons bill
 *   applies automatically. A refund is a separate request (TASK-012).
 * - **Pay-after to credit.** Nothing moves now: lessons before the date stay
 *   pay-after and go on the regular lessons bill; lessons from the date are
 *   read as lesson credit, so the next top-up or catch-up asks for them.
 *
 * Every lesson is read under the option on its own billing date, so the switch
 * is one dated row rather than a rewrite. It is idempotent by operation key,
 * audited, and the family is told.
 */
@Injectable()
export class PaymentOptionSwitchService {
  constructor(private readonly prisma: PrismaService) {}

  /** The clock "today" is read from; tests pin it. */
  now: () => Date = () => new Date();

  async preview(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: { toOption: TutoringPaymentOption; effectiveFrom?: string },
  ): Promise<PaymentOptionSwitchPreviewVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const context = await this.context(this.prisma, orgId, enrollmentId);
    const today = this.today(context);
    const effectiveFrom = input.effectiveFrom ?? defaultSwitchDate(today);
    const changes =
      (await readPaymentOptionChanges(this.prisma, orgId, [enrollmentId])).get(
        enrollmentId,
      ) ?? [];
    const fromOption = paymentOptionOn(context.booked, changes, effectiveFrom);
    const released =
      input.toOption === 'pay_after'
        ? await this.reservationsFrom(this.prisma, context, effectiveFrom)
        : [];
    return {
      enrollmentId,
      classroomTitle: context.classroomTitle,
      familyId: context.familyId,
      currency: context.currency,
      fromOption,
      toOption: input.toOption,
      effectiveFrom,
      releasedCreditMinor: released.reduce((sum, row) => sum + row.reservedMinor, 0),
      releasedLessonCount: released.length,
      needsPayAfterConsent: input.toOption === 'pay_after',
      refusal: switchRefusal({
        today,
        effectiveFrom,
        toOption: input.toOption,
        booked: context.booked,
        changes,
        status: context.status,
      }),
      history: await this.history(orgId, enrollmentId),
    };
  }

  async switchOption(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: SwitchPaymentOptionPayload,
  ): Promise<PaymentOptionSwitchPreviewVM> {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom))
      throw new BadRequestException('Give the effective date as YYYY-MM-DD.');
    await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.tutoringPaymentOptionChange.findUnique({
          where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
          select: { enrollmentId: true },
        });
        if (existing) {
          if (existing.enrollmentId !== enrollmentId)
            throw new ConflictException({
              code: 'operation_key_reused',
              message: 'That operation key belongs to another switch.',
            });
          return;
        }
        // One switch at a time per classroom: the refusal checks read what is current.
        await tx.$queryRaw`
          select id from public.tutoring_enrollments
           where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid for update
        `;
        const context = await this.context(tx, orgId, enrollmentId);
        const changes =
          (await readPaymentOptionChanges(tx, orgId, [enrollmentId])).get(enrollmentId) ??
          [];
        const refusal = switchRefusal({
          today: this.today(context),
          effectiveFrom: input.effectiveFrom,
          toOption: input.toOption,
          booked: context.booked,
          changes,
          status: context.status,
        });
        if (refusal)
          throw new ConflictException({ code: refusal, message: REFUSALS[refusal] });
        const fromOption = paymentOptionOn(context.booked, changes, input.effectiveFrom);
        if (input.toOption === 'pay_after')
          await this.requirePayAfterConsent(tx, context, input);

        const released =
          input.toOption === 'pay_after' && context.billingAccountId
            ? await this.reservationsFrom(tx, context, input.effectiveFrom)
            : [];
        for (const reservation of released)
          await postLedgerOperation(tx, {
            orgId,
            billingAccountId: context.billingAccountId!,
            operationKey: `${input.operationKey}:release:${reservation.occurrenceKey.toISOString()}`,
            operation: { type: 'release' },
            lesson: {
              enrollmentId,
              occurrenceKey: reservation.occurrenceKey,
              learnerProfileId: context.learnerProfileId,
              classroomId: context.classroomId ?? undefined,
            },
            actor: { kind: 'staff', id: staffAccountId },
            reason: `Classroom moved to pay-after from ${input.effectiveFrom}`,
            requestSource: REQUEST_SOURCE,
          });
        const releasedCreditMinor = released.reduce(
          (sum, row) => sum + row.reservedMinor,
          0,
        );
        const change = await tx.tutoringPaymentOptionChange.create({
          data: {
            orgId,
            enrollmentId,
            fromOption,
            toOption: input.toOption,
            effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
            reason: input.reason.trim(),
            actorAccountId: staffAccountId,
            operationKey: input.operationKey,
            payingGuardianAccountId:
              input.toOption === 'pay_after' ? input.payingGuardianAccountId! : null,
            acceptedTermsVersion:
              input.toOption === 'pay_after' ? input.acceptedTermsVersion!.trim() : null,
            releasedCreditMinor: BigInt(releasedCreditMinor),
          },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorKind: 'staff',
            actorId: staffAccountId,
            action: 'payment_option_switched',
            targetId: enrollmentId,
            reason: input.reason.trim(),
            requestSource: REQUEST_SOURCE,
            beforeValues: { paymentOption: fromOption },
            afterValues: {
              paymentOption: input.toOption,
              effectiveFrom: input.effectiveFrom,
              changeId: change.id,
              releasedCreditMinor,
              releasedLessonCount: released.length,
              payingGuardianAccountId: change.payingGuardianAccountId,
              acceptedTermsVersion: change.acceptedTermsVersion,
            },
          },
        });
        await enqueueBillingNotice(tx, {
          orgId,
          familyId: context.familyId,
          verb: 'billing.payment_option.changed',
          dedupeKey: `billing_notice:payment_option:${change.id}`,
          amountMinor: null,
          currency: context.currency,
          toOption: input.toOption,
          effectiveFrom: input.effectiveFrom,
          classroomTitle: context.classroomTitle,
        });
      },
      { timeout: 30_000, maxWait: 5_000 },
    );
    return this.preview(authUserId, orgId, enrollmentId, {
      toOption: input.toOption,
      effectiveFrom: input.effectiveFrom,
    });
  }

  private today(context: SwitchContext) {
    const iso = this.now().toISOString();
    return getLocalDate(iso, context.timezone) ?? iso.slice(0, 10);
  }

  private async context(
    db: Db,
    orgId: string,
    enrollmentId: string,
  ): Promise<SwitchContext> {
    const [row] = await db.$queryRaw<
      Array<Omit<SwitchContext, 'timezone'> & { timezone: string | null }>
    >`
      select enrollment.id as "enrollmentId", enrollment.org_id as "orgId",
             enrollment.billing_family_id as "familyId",
             enrollment.learner_profile_id as "learnerProfileId",
             enrollment.classroom_id as "classroomId", space.title as "classroomTitle",
             enrollment.status, enrollment.payment_option as booked, hold.currency,
             enrollment.policy_snapshot ->> 'billingTimezone' as timezone,
             account.id as "billingAccountId"
        from public.tutoring_enrollments enrollment
        join public.booking_holds hold
          on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
        left join public.learning_spaces space
          on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
        left join public.family_billing_accounts account
          on account.org_id = enrollment.org_id
         and account.family_id = enrollment.billing_family_id
         and account.currency = hold.currency
       where enrollment.org_id = ${orgId}::uuid and enrollment.id = ${enrollmentId}::uuid
         and enrollment.kind = 'recurring'
    `;
    if (!row) throw new NotFoundException('Classroom booking not found');
    return { ...row, timezone: row.timezone ?? 'UTC' };
  }

  /** Lessons from the date that still hold reserved credit, with the amount. */
  private async reservationsFrom(
    db: Db,
    context: SwitchContext,
    effectiveFrom: string,
  ): Promise<Reservation[]> {
    if (!context.billingAccountId) return [];
    const startsAt = toUtcFromLocal(effectiveFrom, '00:00', context.timezone);
    if (!startsAt) throw new RangeError('Invalid billing timezone');
    const rows = await db.$queryRaw<Array<{ occurrenceKey: Date; reserved: bigint }>>`
      select posting.occurrence_key as "occurrenceKey", sum(line.amount)::bigint as reserved
        from public.billing_ledger_postings posting
        join public.billing_ledger_lines line on line.posting_id = posting.id
       where posting.org_id = ${context.orgId}::uuid
         and posting.billing_account_id = ${context.billingAccountId}::uuid
         and posting.enrollment_id = ${context.enrollmentId}::uuid
         and posting.occurrence_key >= ${new Date(startsAt)}::timestamptz
         and line.bucket in ('paid_reserved', 'promo_reserved')
       group by posting.occurrence_key
      having sum(line.amount) > 0
       order by posting.occurrence_key
    `;
    return rows.map((row) => ({
      occurrenceKey: row.occurrenceKey,
      reservedMinor: Number(row.reserved),
    }));
  }

  /** Pay-after needs a guardian who manages the family's billing and accepted terms. */
  private async requirePayAfterConsent(
    tx: Tx,
    context: SwitchContext,
    input: SwitchPaymentOptionPayload,
  ) {
    if (!input.payingGuardianAccountId || !input.acceptedTermsVersion?.trim())
      throw new BadRequestException(
        'Pay-after needs the paying guardian and the terms version they accepted.',
      );
    const [payer] = await tx.$queryRaw<Array<{ id: string }>>`
      select guardian.id from public.accounts guardian
        join public.family_links link on link.org_id = guardian.org_id
         and link.guardian_account_id = guardian.id and link.deleted_at is null
         and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
       where guardian.org_id = ${context.orgId}::uuid
         and guardian.id = ${input.payingGuardianAccountId}::uuid
         and link.family_id = ${context.familyId}::uuid and guardian.deleted_at is null
       limit 1
    `;
    if (!payer)
      throw new BadRequestException(
        'The paying guardian must manage billing for that family.',
      );
  }

  private async history(
    orgId: string,
    enrollmentId: string,
  ): Promise<PaymentOptionChangeVM[]> {
    const rows = await this.prisma.tutoringPaymentOptionChange.findMany({
      where: { orgId, enrollmentId },
      orderBy: { effectiveFrom: 'asc' },
    });
    return rows.map((row) => ({
      changeId: row.id,
      fromOption: row.fromOption as TutoringPaymentOption,
      toOption: row.toOption as TutoringPaymentOption,
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      reason: row.reason,
      releasedCreditMinor: Number(row.releasedCreditMinor),
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

const REFUSALS: Record<NonNullable<ReturnType<typeof switchRefusal>>, string> = {
  effective_date_past: 'A switch cannot start before today.',
  no_change: 'The classroom already uses that option on that date.',
  later_switch_exists: 'A later switch is already scheduled for this classroom.',
  classroom_not_active: 'Only an active classroom can switch.',
};
