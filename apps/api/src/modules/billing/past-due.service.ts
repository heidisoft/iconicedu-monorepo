import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { getLocalDate } from '@iconicedu/utils';
import type {
  BookingApprovalRequestVM,
  PastDueClassroomVM,
  PastDueDecision,
  PastDueOverviewVM,
  RecordPastDueDecisionPayload,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { addDays } from './billing-documents-plan';
import { defaultSwitchDate } from './payment-option-schedule';
import { PaymentOptionSwitchService } from './payment-option-switch.service';
import { requireBillingStaff } from './require-billing-staff';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

const REQUEST_SOURCE = 'billing-api';
const APPROVAL_LIST_DAYS = 14;

/**
 * TASK-017 and TASK-023: classrooms whose family has a top-up or bill past
 * due, with the decision staff last recorded, and pay-after bookings waiting
 * for staff approval. Staff decide, with an audit record, to pause the
 * classroom, release it (lessons continue), or move it to lesson credit with
 * the payment option switch (TASK-010). Nothing here acts automatically.
 */
@Injectable()
export class PastDueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly switches: PaymentOptionSwitchService,
  ) {}

  /** The clock "today" is read from; tests pin it. */
  now: () => Date = () => new Date();

  async overview(authUserId: string, orgId: string): Promise<PastDueOverviewVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const settings = await this.settings(orgId);
    const today = this.today(settings.billingTimezone);
    const rows = await this.prisma.$queryRaw<
      Array<
        Omit<PastDueClassroomVM, 'pastDueMinor' | 'pastGrace' | 'lastDecision'> & {
          pastDue: bigint;
          decision: PastDueDecision | null;
          decisionReason: string | null;
          decidedAt: Date | null;
        }
      >
    >`
      with past_due as (
        select account.family_id, document.currency,
               sum(document.total_due_minor - coalesce((
                 select sum(item.applied_minor) from public.family_payment_items item
                  where item.document_id = document.id and item.applied_minor is not null
               ), 0))::bigint as past_due,
               to_char(min(document.due_date), 'YYYY-MM-DD') as oldest
          from public.billing_documents document
          join public.family_billing_accounts account on account.id = document.billing_account_id
         where document.org_id = ${orgId}::uuid and document.status = 'issued'
           and document.kind <> 'credit_note' and document.due_date < ${today}::date
           and document.total_due_minor > coalesce((
                 select sum(item.applied_minor) from public.family_payment_items item
                  where item.document_id = document.id and item.applied_minor is not null
               ), 0)
         group by account.family_id, document.currency
      )
      select enrollment.id as "enrollmentId", enrollment.billing_family_id as "familyId",
             family.display_name as "familyName",
             coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
             space.title as "classroomTitle", enrollment.payment_option as "paymentOption",
             enrollment.status, past_due.currency, past_due.past_due as "pastDue",
             past_due.oldest as "oldestDueDate",
             decision.after_values ->> 'decision' as decision,
             decision.reason as "decisionReason", decision.created_at as "decidedAt"
        from past_due
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = ${orgId}::uuid
         and enrollment.billing_family_id = past_due.family_id
         and enrollment.status <> 'withdrawn'
        join public.booking_holds hold on hold.org_id = enrollment.org_id
         and hold.id = enrollment.hold_id
         -- ADR-035: a class moved to another currency still answers for its old bills.
         and past_due.currency in (hold.currency, enrollment.billing_currency)
        left join public.families family on family.org_id = enrollment.org_id
         and family.id = enrollment.billing_family_id
        left join public.profiles learner on learner.id = enrollment.learner_profile_id
        left join public.learning_spaces space on space.id = enrollment.classroom_id
        left join lateral (
          select after_values, reason, occurred_at as created_at from public.audit_events
           where org_id = ${orgId}::uuid and target_id = enrollment.id::text
             and action = 'billing.past_due_decision'
           order by occurred_at desc limit 1
        ) decision on true
       order by past_due.oldest, family.display_name nulls last, space.title nulls last
       limit 500
    `;
    const classrooms = rows.map(
      ({ pastDue, decision, decisionReason, decidedAt, ...row }): PastDueClassroomVM => ({
        ...row,
        pastDueMinor: Number(pastDue),
        pastGrace: addDays(row.oldestDueDate, settings.gracePeriodDays) < today,
        lastDecision:
          decision && decidedAt
            ? {
                decision,
                reason: decisionReason ?? '',
                decidedAt: decidedAt.toISOString(),
              }
            : null,
      }),
    );
    return { classrooms, approvals: await this.approvals(orgId) };
  }

  /** Pay-after bookings from past-due families that staff have not approved yet. */
  private async approvals(orgId: string): Promise<BookingApprovalRequestVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        holdId: string;
        familyId: string;
        familyName: string | null;
        learnerName: string | null;
        requestedByAccountId: string;
        termsVersion: string;
        requestedAt: Date;
        expiresAt: Date;
        pastDueMinor: string;
        currency: string;
      }>
    >`
      select request.target_id as "holdId", hold.billing_family_id as "familyId",
             family.display_name as "familyName",
             coalesce(nullif(learner.display_name, ''), learner.first_name) as "learnerName",
             request.after_values ->> 'guardianAccountId' as "requestedByAccountId",
             request.after_values ->> 'termsVersion' as "termsVersion",
             request.occurred_at as "requestedAt", hold.expires_at as "expiresAt",
             request.after_values ->> 'pastDueMinor' as "pastDueMinor",
             request.after_values ->> 'currency' as currency
        from public.audit_events request
        join public.booking_holds hold on hold.org_id = request.org_id and hold.id::text = request.target_id
        left join public.families family on family.org_id = hold.org_id and family.id = hold.billing_family_id
        left join public.profiles learner on learner.id = hold.learner_profile_id
       where request.org_id = ${orgId}::uuid and request.action = 'billing.pay_after_approval_requested'
         and request.occurred_at > now() - make_interval(days => ${APPROVAL_LIST_DAYS}::int)
         and hold.status <> 'confirmed'
         and not exists (
           select 1 from public.audit_events approval
            where approval.org_id = request.org_id
              and approval.action in ('billing.pay_after_past_due_approved', 'billing.pay_after_past_due_declined')
              and approval.after_values ->> 'holdId' = request.target_id
         )
       order by request.occurred_at desc
       limit 200
    `;
    return rows.map((row) => ({
      ...row,
      requestedAt: row.requestedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      pastDueMinor: Number(row.pastDueMinor ?? 0),
    }));
  }

  /**
   * Records the staff decision for a past-due classroom (TASK-017). Pause and
   * release change the classroom's status; move to lesson credit switches the
   * payment option from the next 1st (or the date given). Every decision is
   * an audit record with the staff member and reason.
   */
  async decide(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: RecordPastDueDecisionPayload,
  ) {
    const staffAccountId = await requireBillingStaff(
      authUserId,
      orgId,
      'billing.operate',
    );
    const reason = input.reason.trim();
    if (reason.length < 3)
      throw new BadRequestException('Give a reason for the decision.');
    if (input.decision === 'move_to_credit') {
      if (!input.operationKey)
        throw new BadRequestException('Moving to lesson credit needs an operation key.');
      const settings = await this.settings(orgId);
      const effectiveFrom =
        input.effectiveFrom ?? defaultSwitchDate(this.today(settings.billingTimezone));
      const preview = await this.switches.switchOption(authUserId, orgId, enrollmentId, {
        toOption: 'lesson_credit',
        effectiveFrom,
        reason,
        operationKey: input.operationKey,
      });
      await this.prisma.$transaction((tx) =>
        this.record(tx, orgId, staffAccountId, enrollmentId, {
          decision: 'move_to_credit',
          reason,
          before: { paymentOption: preview.fromOption },
          after: { paymentOption: 'lesson_credit', effectiveFrom },
          dedupe: input.operationKey!,
        }),
      );
      return { enrollmentId, decision: input.decision, effectiveFrom };
    }
    const status = await this.prisma.$transaction(async (tx) => {
      const [enrollment] = await tx.$queryRaw<Array<{ status: string }>>`
        select status from public.tutoring_enrollments
         where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid for update
      `;
      if (!enrollment) throw new NotFoundException('Classroom booking not found');
      if (enrollment.status === 'withdrawn')
        throw new ConflictException({
          code: 'classroom_not_active',
          message: 'This classroom has ended.',
        });
      const next = input.decision === 'pause' ? 'paused' : 'active';
      if (enrollment.status !== next)
        await tx.tutoringEnrollment.update({
          where: { id: enrollmentId },
          data: { status: next },
        });
      await this.record(tx, orgId, staffAccountId, enrollmentId, {
        decision: input.decision,
        reason,
        before: { status: enrollment.status },
        after: { status: next },
      });
      return next;
    });
    return { enrollmentId, decision: input.decision, status };
  }

  private async record(
    tx: Prisma.TransactionClient,
    orgId: string,
    staffAccountId: string,
    enrollmentId: string,
    input: {
      decision: PastDueDecision;
      reason: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      dedupe?: string;
    },
  ) {
    if (input.dedupe) {
      const [existing] = await tx.$queryRaw<Array<{ id: string }>>`
        select id from public.audit_events
         where org_id = ${orgId}::uuid and target_id = ${enrollmentId}
           and action = 'billing.past_due_decision' and after_values ->> 'operationKey' = ${input.dedupe}
         limit 1
      `;
      if (existing) return;
    }
    await recordBillingAudit(tx, {
      orgId,
      actorKind: 'staff',
      actorId: staffAccountId,
      action: 'past_due_decision',
      targetId: enrollmentId,
      reason: input.reason,
      requestSource: REQUEST_SOURCE,
      beforeValues: input.before as Prisma.InputJsonValue,
      afterValues: {
        decision: input.decision,
        ...input.after,
        ...(input.dedupe ? { operationKey: input.dedupe } : {}),
      } as Prisma.InputJsonValue,
    });
  }

  private async settings(orgId: string) {
    const row = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: this.now() } },
      orderBy: { effectiveFrom: 'desc' },
      select: { billingTimezone: true, gracePeriodDays: true },
    });
    return row ?? { billingTimezone: 'UTC', gracePeriodDays: 7 };
  }

  private today(timezone: string) {
    const iso = this.now().toISOString();
    return getLocalDate(iso, timezone) ?? iso.slice(0, 10);
  }
}
