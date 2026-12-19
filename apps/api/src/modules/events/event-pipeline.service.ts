import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { EventPipelineJobKind, EventPipelineJobRow } from '@iconicedu/shared-types';

import { AnalyticsService } from '@iconicedu/api/analytics/analytics.service';
import { projectActivityEvents } from '@iconicedu/api/lib/activity-feed/projector/project-activity-events';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { ActivityWorkerService } from '@iconicedu/api/modules/activity-worker/activity-worker.service';
import { NotificationService } from '@iconicedu/api/modules/events/notification.service';
import { ReminderReconcileService } from '@iconicedu/api/modules/reminders/reminder-reconcile.service';
import { RemindersService } from '@iconicedu/api/modules/reminders/reminders.service';

const DEFAULT_JOB_LIMIT = 100;
const DEFAULT_LEASE_SECONDS = 120;
const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 10 * 60_000;

type JobKindMetrics = {
  claimed: number;
  succeeded: number;
  suppressed: number;
  failed: number;
  deadLettered: number;
  attempts: Record<'1' | '2' | '3-5' | '6+', number>;
  projectionWrites: { inserted: number; updated: number; unchanged: number };
};

function attemptBucket(attemptCount: number): keyof JobKindMetrics['attempts'] {
  if (attemptCount <= 0) return '1';
  if (attemptCount === 1) return '2';
  if (attemptCount <= 4) return '3-5';
  return '6+';
}

function makeJobKindMetrics(): JobKindMetrics {
  return {
    claimed: 0,
    succeeded: 0,
    suppressed: 0,
    failed: 0,
    deadLettered: 0,
    attempts: { '1': 0, '2': 0, '3-5': 0, '6+': 0 },
    projectionWrites: { inserted: 0, updated: 0, unchanged: 0 },
  };
}

function resolveRetryDelayMs(attemptCount: number) {
  const exponential = RETRY_BASE_MS * 2 ** Math.max(0, attemptCount - 1);
  const jitter = Math.floor(Math.random() * 2_000);
  return Math.min(RETRY_MAX_MS, exponential + jitter);
}

function isRetryableError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return !/invalid|unauthorized|forbidden|not found|missing/i.test(message);
}

@Injectable()
export class EventPipelineService {
  constructor(
    private readonly activityWorkerService: ActivityWorkerService,
    private readonly notificationService: NotificationService,
    private readonly reminderReconcileService: ReminderReconcileService,
    private readonly remindersService: RemindersService,
    private readonly analytics: AnalyticsService,
  ) {}

  private getSupabase(): SupabaseServiceClient {
    return createSupabaseServiceClient();
  }

  async dispatchDueJobs(input: {
    leaseOwner: string;
    limit?: number;
    leaseSeconds?: number;
    jobKinds?: EventPipelineJobKind[];
    pushOnly?: boolean;
    reconcileOnly?: boolean;
    orgId?: string;
  }) {
    const supabase = this.getSupabase();
    const runId = randomUUID();
    const startedAt = Date.now();
    const claimResponse = await supabase.rpc(
      input.pushOnly
        ? input.orgId
          ? 'claim_due_org_push_notification_jobs'
          : 'claim_due_push_notification_jobs'
        : input.reconcileOnly
          ? input.orgId
            ? 'claim_due_org_schedule_reconciliation_jobs'
            : 'claim_due_schedule_reconciliation_jobs'
          : input.orgId
            ? 'claim_due_org_event_pipeline_jobs'
            : 'claim_due_event_pipeline_jobs',
      {
        ...(input.orgId ? { p_org_id: input.orgId } : {}),
        p_limit: input.limit ?? DEFAULT_JOB_LIMIT,
        p_lease_owner: input.leaseOwner,
        p_lease_seconds: input.leaseSeconds ?? DEFAULT_LEASE_SECONDS,
        ...(input.pushOnly || input.reconcileOnly
          ? {}
          : { p_job_kinds: input.jobKinds?.length ? input.jobKinds : null }),
      },
    );

    if (claimResponse.error) {
      throw new Error(claimResponse.error.message);
    }

    const jobs = (claimResponse.data ?? []) as EventPipelineJobRow[];
    let succeeded = 0;
    let suppressed = 0;
    let failed = 0;
    let deadLettered = 0;
    const byJobKind: Partial<Record<EventPipelineJobKind, JobKindMetrics>> = {};

    for (const job of jobs) {
      const metrics = (byJobKind[job.job_kind] ??= makeJobKindMetrics());
      metrics.claimed += 1;
      metrics.attempts[attemptBucket(job.attempt_count ?? 0)] += 1;
      try {
        const result = await this.processJob(supabase, job);
        if (job.job_kind === 'activity.project' && result?.details) {
          const projectionDetails = result.details as Awaited<
            ReturnType<typeof projectActivityEvents>
          >;
          for (const action of ['inserted', 'updated', 'unchanged'] as const) {
            const count = projectionDetails[action];
            if (typeof count === 'number') metrics.projectionWrites[action] += count;
          }
          this.analytics.capture('api activity projection completed', {
            jobId: job.id,
            eventId:
              typeof job.payload?.eventId === 'string'
                ? job.payload.eventId
                : job.source_id,
            attempt: attemptBucket(job.attempt_count ?? 0),
            eventsLoaded: projectionDetails.eventsLoaded,
            eventsProjected: projectionDetails.eventsProjected,
            eventsFailed: projectionDetails.eventsFailed,
            recipientRowsAttempted: projectionDetails.recipientRowsAttempted,
            inserted: projectionDetails.inserted,
            updated: projectionDetails.updated,
            unchanged: projectionDetails.unchanged,
            durationMs: projectionDetails.durationMs,
            eventAttempts: projectionDetails.eventAttempts,
          });
          if (Number(projectionDetails.eventsFailed) > 0) {
            throw new Error('Activity projection failed');
          }
        }
        if (result?.status === 'suppressed') {
          await this.markSuppressed(supabase, job, result.details);
          suppressed += 1;
          metrics.suppressed += 1;
        } else {
          await this.markSucceeded(supabase, job);
          succeeded += 1;
          metrics.succeeded += 1;
        }
      } catch (error) {
        const deadLetter = await this.markFailedOrDeadLetter(supabase, job, error);
        failed += 1;
        metrics.failed += 1;
        if (deadLetter) {
          deadLettered += 1;
          metrics.deadLettered += 1;
        }
      }
    }

    // Periodic repair pass: re-enqueue reconciliation for eligible schedules whose
    // reminder/completion jobs are missing or whose rolling window has drifted.
    // Manual org-scoped runs skip global maintenance, matching the other workers.
    let reconciliationRepair: { requeued: number } | undefined;
    if (input.reconcileOnly && !input.orgId) {
      try {
        reconciliationRepair =
          await this.reminderReconcileService.repairStaleScheduleReconciliation({
            supabase,
          });
      } catch {
        reconciliationRepair = { requeued: 0 };
      }
    }

    const result = {
      runId,
      claimed: jobs.length,
      succeeded,
      suppressed,
      failed,
      deadLettered,
      ...(reconciliationRepair ? { reconciliationRepair } : {}),
      durationMs: Date.now() - startedAt,
    };
    this.analytics.capture('api event pipeline dispatch completed', {
      claimed: result.claimed,
      succeeded: result.succeeded,
      suppressed: result.suppressed,
      failed: result.failed,
      deadLettered: result.deadLettered,
      durationMs: result.durationMs,
      byJobKind,
      orgScoped: Boolean(input.orgId),
      pushOnly: Boolean(input.pushOnly),
      reconcileOnly: Boolean(input.reconcileOnly),
    });
    return result;
  }

  private async processJob(supabase: SupabaseServiceClient, job: EventPipelineJobRow) {
    if (job.job_kind === 'activity.generate') {
      await this.activityWorkerService.processEventPipelineGenerationJob(job, supabase);
      await this.markOutboxProcessed(supabase, job);
      return { details: { sourceKind: job.source_kind ?? null } };
    }

    if (job.job_kind === 'activity.project') {
      const eventId =
        typeof job.payload?.eventId === 'string' ? job.payload.eventId : job.source_id;
      if (!eventId) {
        throw new Error('Missing eventId for activity.project job');
      }
      const result = await projectActivityEvents(supabase, {
        eventIds: [eventId],
        limit: 1,
      });
      return { details: result };
    }

    if (job.job_kind === 'notification.prepare') {
      const eventId =
        typeof job.payload?.eventId === 'string' ? job.payload.eventId : job.source_id;
      const recipientProfileIds = Array.isArray(job.payload?.recipientProfileIds)
        ? job.payload.recipientProfileIds.filter(
            (value): value is string => typeof value === 'string',
          )
        : [];
      if (!eventId) {
        throw new Error('Missing eventId for notification.prepare job');
      }
      const result = await this.notificationService.prepareForActivityEvent({
        supabase,
        eventId,
        recipientProfileIds,
        createdBy: job.created_by ?? null,
      });
      return result.suppressed
        ? { status: 'suppressed' as const, details: result }
        : { details: result };
    }

    if (job.job_kind === 'notification.deliver') {
      const result = await this.notificationService.deliver({ supabase, job });
      if (result && 'suppressed' in result && result.suppressed) {
        return { status: 'suppressed' as const, details: result };
      }
      return { details: result ?? {} };
    }

    if (job.job_kind === 'reminder.reconcile') {
      const scheduleId =
        typeof job.payload?.scheduleId === 'string'
          ? job.payload.scheduleId
          : job.source_id;
      if (!scheduleId) {
        throw new Error('Missing scheduleId for reminder.reconcile job');
      }
      const result =
        await this.reminderReconcileService.reconcileNextReminderJobForSchedule({
          orgId: job.org_id,
          scheduleId,
        });
      return { details: result as unknown as Record<string, unknown> };
    }

    if (job.job_kind === 'reminder.dispatch') {
      const result = await this.remindersService.dispatchDueReminderJobs({
        leaseOwner: `event-pipeline:${job.id}`,
        orgId: job.org_id,
        limit:
          typeof job.payload?.limit === 'number'
            ? Math.max(1, Math.floor(job.payload.limit))
            : 100,
        leaseSeconds:
          typeof job.payload?.leaseSeconds === 'number'
            ? Math.max(30, Math.floor(job.payload.leaseSeconds))
            : 120,
      });
      return { details: result as unknown as Record<string, unknown> };
    }

    throw new Error(`Unsupported event pipeline job kind: ${job.job_kind}`);
  }

  private async markOutboxProcessed(
    supabase: SupabaseServiceClient,
    job: EventPipelineJobRow,
  ) {
    if (!job.outbox_id) {
      return;
    }
    const now = new Date().toISOString();
    const response = await supabase
      .from('event_outbox')
      .update({
        status: 'processed',
        processed_at: now,
        last_error: null,
        updated_at: now,
      })
      .eq('id', job.outbox_id)
      .eq('org_id', job.org_id);
    if (response.error) {
      throw new Error(response.error.message);
    }
  }

  // Success writes no event_pipeline_logs row: the job row already records the
  // outcome, nothing reads success logs, and one log per success (mostly
  // reminder.reconcile) grew the table to ~1.8M rows. Failures, dead letters,
  // and suppressions are still logged.
  private async markSucceeded(supabase: SupabaseServiceClient, job: EventPipelineJobRow) {
    const now = new Date().toISOString();
    const response = await supabase
      .from('event_pipeline_jobs')
      .update({
        status: 'succeeded',
        dispatched_at: now,
        lease_owner: null,
        lease_until: null,
        next_attempt_at: null,
        last_error: null,
        updated_at: now,
      })
      .eq('id', job.id)
      .eq('org_id', job.org_id);
    if (response.error) {
      throw new Error(response.error.message);
    }
  }

  private async markSuppressed(
    supabase: SupabaseServiceClient,
    job: EventPipelineJobRow,
    details?: Record<string, unknown>,
  ) {
    const now = new Date().toISOString();
    const response = await supabase
      .from('event_pipeline_jobs')
      .update({
        status: 'suppressed',
        dispatched_at: now,
        lease_owner: null,
        lease_until: null,
        next_attempt_at: null,
        last_error: null,
        updated_at: now,
      })
      .eq('id', job.id)
      .eq('org_id', job.org_id);
    if (response.error) {
      throw new Error(response.error.message);
    }
    await this.log(supabase, job, 'suppressed', details ?? {});
  }

  private async markFailedOrDeadLetter(
    supabase: SupabaseServiceClient,
    job: EventPipelineJobRow,
    error: unknown,
  ) {
    const now = new Date();
    const nextAttemptCount = (job.attempt_count ?? 0) + 1;
    const retryable = isRetryableError(error);
    const shouldDeadLetter = !retryable || nextAttemptCount >= (job.max_attempts ?? 8);
    const lastError = error instanceof Error ? error.message : String(error);
    const response = await supabase
      .from('event_pipeline_jobs')
      .update(
        shouldDeadLetter
          ? {
              status: 'dead_letter',
              attempt_count: nextAttemptCount,
              lease_owner: null,
              lease_until: null,
              next_attempt_at: null,
              last_error: lastError,
              updated_at: now.toISOString(),
            }
          : {
              status: 'failed',
              attempt_count: nextAttemptCount,
              lease_owner: null,
              lease_until: null,
              next_attempt_at: new Date(
                now.getTime() + resolveRetryDelayMs(nextAttemptCount),
              ).toISOString(),
              last_error: lastError,
              updated_at: now.toISOString(),
            },
      )
      .eq('id', job.id)
      .eq('org_id', job.org_id);
    if (response.error) {
      throw new Error(response.error.message);
    }

    if (job.outbox_id) {
      await supabase
        .from('event_outbox')
        .update({
          status: shouldDeadLetter ? 'dead_letter' : 'failed',
          last_error: lastError,
          updated_at: now.toISOString(),
        })
        .eq('id', job.outbox_id)
        .eq('org_id', job.org_id);
    }

    await this.log(
      supabase,
      job,
      shouldDeadLetter ? 'fatal_failure' : 'retryable_failure',
      { error: lastError },
    );
    return shouldDeadLetter;
  }

  private async log(
    supabase: SupabaseServiceClient,
    job: EventPipelineJobRow,
    result: 'suppressed' | 'retryable_failure' | 'fatal_failure' | 'canceled',
    details: Record<string, unknown>,
  ) {
    const now = new Date().toISOString();
    const response = await supabase.from('event_pipeline_logs').insert({
      org_id: job.org_id,
      job_id: job.id,
      outbox_id: job.outbox_id ?? null,
      job_kind: job.job_kind,
      result,
      details,
      created_at: now,
      updated_at: now,
    });
    if (response.error) {
      throw new Error(response.error.message);
    }
  }
}
