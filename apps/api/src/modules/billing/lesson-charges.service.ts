import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { FxRatesService } from '@iconicedu/api/modules/fx/fx-rates.service';
import { serviceFxLookup } from './tutor-pay-fx';
import type { LessonAdjustmentsVM } from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  applyLessonEvaluation,
  recordLessonEvaluationFailure,
} from './lesson-charge.repository';
import {
  lookupScheduledOccurrence,
  readLessonEvaluation,
  type LessonScope,
  type OccurrenceLookup,
} from './lesson-charge.reader';
import { ANSWERS_THIS_LESSON } from './lesson-answers';
import { requireBillingStaff } from './require-billing-staff';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

const SWEEP_LIMIT = 50;

export const LESSON_RESOLUTION_DECISIONS = [
  'delivered',
  'teacher_absent',
  'did_not_happen',
  'student_absent',
  'not_billable',
] as const;
export type LessonResolutionDecision = (typeof LESSON_RESOLUTION_DECISIONS)[number];

/**
 * TASK-005: posts each enrolled lesson's billing outcome to the ledger. The
 * sweep runs every minute from the classroom dispatch worker and evaluates
 * only lessons whose completions or staff resolutions changed since their
 * last evaluation, or whose undo window has just closed. Every write is
 * keyed by lesson and outcome version, so a lesson evaluated twice posts once.
 */
type LessonResolutionInput = {
  enrollmentId: string;
  occurrenceKey: Date;
  decision: LessonResolutionDecision;
  verifiedMinutes?: number;
  reason: string;
  /** The lesson's schedule, when the caller knows which of the class's it is. */
  scheduleId?: string;
};

@Injectable()
export class LessonChargesService {
  private readonly logger = new Logger(LessonChargesService.name);
  private lookupOccurrence: OccurrenceLookup = lookupScheduledOccurrence;

  constructor(
    private readonly prisma: PrismaService,
    // Locks a tutor pay month's exchange rate from the live feed (ADR-026).
    @Optional() private readonly fx?: FxRatesService,
  ) {}

  /** Test seam for the schedule lookup, which otherwise calls Supabase. */
  useOccurrenceLookup(lookup: OccurrenceLookup) {
    this.lookupOccurrence = lookup;
  }

  async evaluate(scope: LessonScope, now = new Date()) {
    const evaluation = await readLessonEvaluation(
      this.prisma,
      scope,
      now,
      this.lookupOccurrence,
      this.fx
        ? serviceFxLookup((base, at, orgId) => this.fx!.ratesFor(base, at, orgId))
        : undefined,
    );
    if (!evaluation) return null;
    return applyLessonEvaluation(this.prisma, evaluation, now);
  }

  /** Lessons whose billing inputs changed since they were last evaluated. */
  async dueLessons(now = new Date(), limit = SWEEP_LIMIT) {
    return this.prisma.$queryRaw<LessonScope[]>`
      with inputs as (
        select enrollment.org_id as "orgId", enrollment.id as "enrollmentId",
               schedule.id as "scheduleId", completion.occurrence_key as "occurrenceKey",
               max(completion.updated_at) as changed_at,
               bool_or(completion.status <> 'pending') as answered
          from public.class_session_completions completion
          join public.class_schedules schedule
            on schedule.org_id = completion.org_id and schedule.id = completion.schedule_id
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = schedule.org_id
           and enrollment.classroom_id = schedule.source_learning_space_id
         where completion.deleted_at is null
           and schedule.deleted_at is null
           and schedule.source_kind = 'class_session'
           and enrollment.provisioning_status = 'provisioned'
           and ${ANSWERS_THIS_LESSON}
           -- Never charge lessons from before billing started (plan §1.2); the exact
           -- billing-date check happens per lesson in the billing timezone.
           and completion.occurrence_key >= enrollment.billing_start_date - interval '1 day'
         group by 1, 2, 3, 4
        union all
        select resolution.org_id, resolution.enrollment_id, state.schedule_id,
               resolution.occurrence_key, 
               max(greatest(resolution.created_at, resolution.undone_at)), true
          from public.lesson_billing_resolutions resolution
          join public.lesson_billing_states state
            on state.org_id = resolution.org_id
           and state.enrollment_id = resolution.enrollment_id
           and state.occurrence_key = resolution.occurrence_key
         group by 1, 2, 3, 4
        union all
        -- ADR-044: attendance staff's answer holds the lesson until billing staff decide.
        select proposal.org_id, enrollment.id, proposal.schedule_id,
               proposal.occurrence_key, max(proposal.created_at), true
          from public.session_attendance_proposals proposal
          join public.class_schedules schedule
            on schedule.org_id = proposal.org_id and schedule.id = proposal.schedule_id
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = schedule.org_id
           and enrollment.classroom_id = schedule.source_learning_space_id
         where schedule.deleted_at is null and schedule.source_kind = 'class_session'
           and enrollment.provisioning_status = 'provisioned'
           and proposal.occurrence_key >= enrollment.billing_start_date - interval '1 day'
         group by 1, 2, 3, 4
        union all
        -- TASK-014: staff cancellations and make-ups change a lesson's outcome.
        select change.org_id, change.enrollment_id, change.schedule_id,
               change.occurrence_key, max(change.created_at), true
          from public.tutoring_lesson_changes change
         group by 1, 2, 3, 4
      ), latest as (
        select "orgId", "enrollmentId", "scheduleId", "occurrenceKey",
               max(changed_at) as changed_at, bool_or(answered) as answered
          from inputs group by 1, 2, 3, 4
      )
      select latest."orgId", latest."enrollmentId", latest."scheduleId", latest."occurrenceKey"
        from latest
        left join public.lesson_billing_states state
          on state.org_id = latest."orgId"
         and state.enrollment_id = latest."enrollmentId"
         and state.occurrence_key = latest."occurrenceKey"
       where (state.org_id is null and latest.answered)
          or state.next_check_at <= ${now}::timestamptz
          or (state.next_check_at is null
              and (state.inputs_seen_at is null or latest.changed_at > state.inputs_seen_at))
       order by latest."occurrenceKey"
       limit ${limit}
    `;
  }

  async sweep(now = new Date(), limit = SWEEP_LIMIT) {
    const due = await this.dueLessons(now, limit);
    let changed = 0;
    let failed = 0;
    for (const scope of due) {
      try {
        const result = await this.evaluate(scope, now);
        if (result?.changed) changed += 1;
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Lesson ${scope.enrollmentId}@${scope.occurrenceKey.toISOString()} not posted: ${message}`,
        );
        await recordLessonEvaluationFailure(this.prisma, scope, message, now);
      }
    }
    return { due: due.length, changed, failed };
  }

  /**
   * A staff decision for a lesson on hold (plan §1.2). It is recorded and
   * audited now and posted once its 60-second undo window closes.
   */
  async resolve(authUserId: string, orgId: string, input: LessonResolutionInput) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    return this.recordResolution(actorId, orgId, input);
  }

  /** `resolve` for a caller that already checked this person may decide it. */
  async recordResolution(actorId: string, orgId: string, input: LessonResolutionInput) {
    const lesson = await this.prisma.$queryRaw<Array<{ scheduleId: string }>>`
      select schedule.id as "scheduleId"
        from public.tutoring_enrollments enrollment
        join public.class_schedules schedule
          on schedule.org_id = enrollment.org_id
         and schedule.source_learning_space_id = enrollment.classroom_id
         and schedule.deleted_at is null
         and schedule.source_kind = 'class_session'
       where enrollment.org_id = ${orgId}::uuid and enrollment.id = ${input.enrollmentId}::uuid
         and (${input.scheduleId ?? null}::uuid is null or schedule.id = ${input.scheduleId ?? null}::uuid)
       limit 1
    `;
    if (!lesson[0]) throw new NotFoundException('Lesson not found');
    const scope = {
      orgId,
      enrollmentId: input.enrollmentId,
      scheduleId: lesson[0].scheduleId,
      occurrenceKey: input.occurrenceKey,
    };
    const resolution = await this.prisma.$transaction(async (tx) => {
      const row = await tx.lessonBillingResolution.create({
        data: {
          orgId,
          enrollmentId: input.enrollmentId,
          occurrenceKey: input.occurrenceKey,
          decision: input.decision,
          verifiedMinutes: input.decision === 'delivered' ? input.verifiedMinutes : null,
          actorAccountId: actorId,
          reason: input.reason.trim(),
        },
      });
      // The sweep picks up resolutions for lessons it has already seen.
      await tx.$executeRaw`
        insert into public.lesson_billing_states
          (org_id, enrollment_id, occurrence_key, schedule_id, status, next_check_at)
        values (${orgId}::uuid, ${input.enrollmentId}::uuid, ${input.occurrenceKey}::timestamptz,
                ${scope.scheduleId}::uuid, 'waiting', ${new Date(row.createdAt.getTime() + 61_000)}::timestamptz)
        on conflict (org_id, enrollment_id, occurrence_key) do update
          set next_check_at = excluded.next_check_at
      `;
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId,
        action: 'lesson_outcome_resolved',
        targetId: row.id,
        reason: row.reason,
        requestSource: 'billing-api',
        beforeValues: {},
        afterValues: {
          enrollmentId: input.enrollmentId,
          occurrenceKey: input.occurrenceKey.toISOString(),
          decision: row.decision,
          verifiedMinutes: row.verifiedMinutes,
        },
      });
      return row;
    });
    return {
      resolutionId: resolution.id,
      appliesAt: new Date(resolution.createdAt.getTime() + 61_000).toISOString(),
    };
  }

  /** Lessons staff must decide: on hold, or failing to post. */
  async listAttention(authUserId: string, orgId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.lessonBillingState.findMany({
      where: { orgId, OR: [{ status: 'on_hold' }, { lastError: { not: null } }] },
      orderBy: { occurrenceKey: 'asc' },
      take: 200,
    });
    return {
      lessons: rows.map((row) => ({
        enrollmentId: row.enrollmentId,
        scheduleId: row.scheduleId,
        occurrenceKey: row.occurrenceKey.toISOString(),
        status: row.status,
        attempts: row.attempts,
        lastError: row.lastError,
        evaluatedAt: row.evaluatedAt.toISOString(),
      })),
    };
  }

  /**
   * TASK-015: lesson changes billing has not finished applying. A lesson on an
   * issued bill whose charge changed is pending until the family's next bill
   * carries its adjustment line; a lesson that fails to post is listed with
   * its error. Draft bills are corrected when the charge changes.
   */
  async listAdjustments(authUserId: string, orgId: string): Promise<LessonAdjustmentsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const pending = await this.prisma.$queryRaw<
      Array<{
        enrollmentId: string;
        occurrenceKey: Date;
        documentId: string;
        documentNumber: bigint | null;
        billedMinor: bigint;
        currentMinor: bigint;
        currency: string;
      }>
    >`
      select charge.enrollment_id as "enrollmentId", charge.occurrence_key as "occurrenceKey",
             document.id as "documentId", document.number as "documentNumber",
             line.amount_minor as "billedMinor",
             case when current_charge.outcome = 'billable'
                       and current_charge.payment_option = 'pay_after'
                  then current_charge.family_price_minor + current_charge.tax_minor
                  else 0 end as "currentMinor",
             document.currency
        from public.billing_document_lines line
        join public.billing_documents document on document.id = line.document_id
        join public.lesson_charges charge on charge.id = line.lesson_charge_id
        join lateral (
          select * from public.lesson_charges newer
           where newer.org_id = charge.org_id and newer.enrollment_id = charge.enrollment_id
             and newer.occurrence_key = charge.occurrence_key
           order by newer.version desc limit 1
        ) current_charge on current_charge.version > charge.version
       where document.org_id = ${orgId}::uuid
         and document.status in ('issued', 'paid') and line.line_kind = 'lesson'
         and not exists (
           select 1 from public.billing_document_lines adjustment
            where adjustment.adjusts_line_id = line.id
         )
       order by charge.occurrence_key
       limit 200
    `;
    const failed = await this.prisma.lessonBillingState.findMany({
      where: { orgId, lastError: { not: null } },
      orderBy: { occurrenceKey: 'asc' },
      take: 200,
    });
    return {
      pending: pending.map((row) => ({
        enrollmentId: row.enrollmentId,
        occurrenceKey: row.occurrenceKey.toISOString(),
        documentId: row.documentId,
        documentNumber: row.documentNumber === null ? null : Number(row.documentNumber),
        billedMinor: Number(row.billedMinor),
        currentMinor: Number(row.currentMinor),
        currency: row.currency,
      })),
      failed: failed.map((row) => ({
        enrollmentId: row.enrollmentId,
        occurrenceKey: row.occurrenceKey.toISOString(),
        attempts: row.attempts,
        lastError: row.lastError,
      })),
    };
  }
}
