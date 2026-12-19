import { EventPipelineService } from '@iconicedu/api/modules/events/event-pipeline.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { projectActivityEvents } from '@iconicedu/api/lib/activity-feed/projector/project-activity-events';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/activity-feed/projector/project-activity-events', () => ({
  projectActivityEvents: jest.fn(),
}));

describe('EventPipelineService', () => {
  const createSupabaseServiceClientMock = jest.mocked(createSupabaseServiceClient);
  const projectActivityEventsMock = jest.mocked(projectActivityEvents);
  const activityWorkerService = {
    processEventPipelineGenerationJob: jest.fn(),
  };
  const notificationService = {
    prepareForActivityEvent: jest.fn(),
    deliver: jest.fn(),
  };
  const reminderReconcileService = {
    reconcileNextReminderJobForSchedule: jest.fn(),
  };
  const remindersService = {
    dispatchDueReminderJobs: jest.fn(),
  };
  const analytics = {
    capture: jest.fn(),
  };

  function makeEqChain() {
    const chain = {
      eq: jest.fn(() => chain),
    };
    return chain;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    projectActivityEventsMock.mockReset();
    activityWorkerService.processEventPipelineGenerationJob.mockReset();
    notificationService.prepareForActivityEvent.mockReset();
    notificationService.deliver.mockReset();
    reminderReconcileService.reconcileNextReminderJobForSchedule.mockReset();
    remindersService.dispatchDueReminderJobs.mockReset();
    analytics.capture.mockReset();
    jest.useFakeTimers().setSystemTime(new Date('2030-04-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([false, true])(
    'claims unified jobs and handles projection failure=%s',
    async (projectionFailed) => {
      const updates: unknown[] = [];
      const inserts: unknown[] = [];
      const eqChain = makeEqChain();
      const rpc = jest.fn(async () => ({
        data: [
          {
            id: 'job-1',
            org_id: 'org-1',
            outbox_id: null,
            job_kind: 'activity.project',
            source_id: 'event-1',
            dedupe_key: 'activity.project:event-1',
            payload: { eventId: 'event-1' },
            priority: 60,
            status: 'leased',
            attempt_count: 0,
            max_attempts: 8,
            run_at: '2030-04-01T00:00:00.000Z',
            created_at: '2030-04-01T00:00:00.000Z',
            updated_at: '2030-04-01T00:00:00.000Z',
          },
        ],
        error: null,
      }));
      const from = jest.fn(() => ({
        update: jest.fn((payload) => {
          updates.push(payload);
          return eqChain;
        }),
        insert: jest.fn((payload) => {
          inserts.push(payload);
          return { error: null };
        }),
      }));
      createSupabaseServiceClientMock.mockReturnValue({ rpc, from } as never);
      projectActivityEventsMock.mockResolvedValue({
        processed: 1,
        eventsLoaded: 1,
        eventsProjected: projectionFailed ? 0 : 1,
        eventsFailed: projectionFailed ? 1 : 0,
        recipientRowsAttempted: 1,
        inserted: 0,
        updated: 0,
        unchanged: 1,
        eventAttempts: [{ eventId: 'event-1', eventType: 'message.posted', attempt: 1 }],
        durationMs: 4,
      });

      const service = new EventPipelineService(
        activityWorkerService as never,
        notificationService as never,
        reminderReconcileService as never,
        remindersService as never,
        analytics as never,
      );

      const result = await service.dispatchDueJobs({
        leaseOwner: 'test-worker',
        limit: 5,
        leaseSeconds: 45,
        jobKinds: ['activity.project'],
      });

      expect(rpc).toHaveBeenCalledWith('claim_due_event_pipeline_jobs', {
        p_limit: 5,
        p_lease_owner: 'test-worker',
        p_lease_seconds: 45,
        p_job_kinds: ['activity.project'],
      });
      expect(projectActivityEventsMock).toHaveBeenCalledWith(expect.anything(), {
        eventIds: ['event-1'],
        limit: 1,
      });
      if (projectionFailed) {
        expect(updates).toContainEqual(
          expect.objectContaining({ status: 'failed', attempt_count: 1 }),
        );
        expect(updates).not.toContainEqual(
          expect.objectContaining({ status: 'succeeded' }),
        );
        expect(result).toEqual(
          expect.objectContaining({ claimed: 1, succeeded: 0, failed: 1 }),
        );
        expect(analytics.capture).toHaveBeenCalledWith(
          'api activity projection completed',
          expect.objectContaining({ eventsFailed: 1, unchanged: 1 }),
        );
        return;
      }
      expect(updates).toContainEqual(
        expect.objectContaining({
          status: 'succeeded',
          dispatched_at: '2030-04-01T00:00:00.000Z',
          lease_owner: null,
          lease_until: null,
        }),
      );
      expect(inserts).toEqual([]);
      expect(from).not.toHaveBeenCalledWith('event_pipeline_logs');
      expect(result).toEqual(
        expect.objectContaining({ claimed: 1, succeeded: 1, failed: 0 }),
      );
      expect(analytics.capture).toHaveBeenCalledWith(
        'api event pipeline dispatch completed',
        expect.objectContaining({
          byJobKind: expect.objectContaining({
            'activity.project': expect.objectContaining({
              claimed: 1,
              succeeded: 1,
              projectionWrites: { inserted: 0, updated: 0, unchanged: 1 },
            }),
          }),
        }),
      );
    },
  );

  it('marks invalid notification delivery payloads dead letter', async () => {
    const updates: unknown[] = [];
    const inserts: unknown[] = [];
    const eqChain = makeEqChain();
    const rpc = jest.fn(async () => ({
      data: [
        {
          id: 'job-1',
          org_id: 'org-1',
          outbox_id: 'outbox-1',
          job_kind: 'notification.deliver',
          source_id: 'event-1',
          dedupe_key: 'notification.deliver:event-1',
          payload: {},
          priority: 80,
          status: 'leased',
          attempt_count: 7,
          max_attempts: 8,
          run_at: '2030-04-01T00:00:00.000Z',
          created_at: '2030-04-01T00:00:00.000Z',
          updated_at: '2030-04-01T00:00:00.000Z',
        },
      ],
      error: null,
    }));
    const from = jest.fn(() => ({
      update: jest.fn((payload) => {
        updates.push(payload);
        return eqChain;
      }),
      insert: jest.fn((payload) => {
        inserts.push(payload);
        return { error: null };
      }),
    }));
    createSupabaseServiceClientMock.mockReturnValue({ rpc, from } as never);
    notificationService.deliver.mockRejectedValue(
      new Error('Invalid notification delivery payload'),
    );

    const service = new EventPipelineService(
      activityWorkerService as never,
      notificationService as never,
      reminderReconcileService as never,
      remindersService as never,
      analytics as never,
    );

    const result = await service.dispatchDueJobs({ leaseOwner: 'test-worker' });

    expect(updates).toContainEqual(
      expect.objectContaining({
        status: 'dead_letter',
        attempt_count: 8,
        next_attempt_at: null,
        last_error: 'Invalid notification delivery payload',
      }),
    );
    expect(updates).toContainEqual(
      expect.objectContaining({
        status: 'dead_letter',
        last_error: 'Invalid notification delivery payload',
      }),
    );
    expect(inserts).toContainEqual(
      expect.objectContaining({
        org_id: 'org-1',
        job_id: 'job-1',
        outbox_id: 'outbox-1',
        job_kind: 'notification.deliver',
        result: 'fatal_failure',
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({ claimed: 1, failed: 1, deadLettered: 1 }),
    );
  });
  it.each([
    [false, 'claim_due_org_event_pipeline_jobs'],
    [true, 'claim_due_org_push_notification_jobs'],
  ])(
    'scopes manual event dispatch (pushOnly=%s) to the authorized organization',
    async (pushOnly, claimRpc) => {
      const rpc = jest.fn(async () => ({ data: [], error: null }));
      createSupabaseServiceClientMock.mockReturnValue({ rpc } as never);
      const service = new EventPipelineService(
        activityWorkerService as never,
        notificationService as never,
        reminderReconcileService as never,
        remindersService as never,
        analytics as never,
      );
      await service.dispatchDueJobs({
        orgId: 'org-1',
        pushOnly,
        leaseOwner: 'admin-test',
      });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith(
        claimRpc,
        expect.objectContaining({ p_org_id: 'org-1' }),
      );
    },
  );

  it('gives push delivery its own queue claim and worker budget', async () => {
    const rpc = jest.fn(async () => ({ data: [], error: null }));
    createSupabaseServiceClientMock.mockReturnValue({ rpc } as never);
    const service = new EventPipelineService(
      activityWorkerService as never,
      notificationService as never,
      reminderReconcileService as never,
      remindersService as never,
      analytics as never,
    );
    await service.dispatchDueJobs({
      leaseOwner: 'push-worker',
      pushOnly: true,
      limit: 25,
    });
    expect(rpc).toHaveBeenCalledWith('claim_due_push_notification_jobs', {
      p_limit: 25,
      p_lease_owner: 'push-worker',
      p_lease_seconds: 120,
    });
    expect(analytics.capture).toHaveBeenCalledWith(
      'api event pipeline dispatch completed',
      expect.objectContaining({ claimed: 0, succeeded: 0, failed: 0, byJobKind: {} }),
    );
  });

  it('gives schedule reconciliation its own queue claim and repair pass', async () => {
    const rpc = jest.fn(async () => ({ data: [], error: null }));
    createSupabaseServiceClientMock.mockReturnValue({ rpc } as never);
    const repairStaleScheduleReconciliation = jest
      .fn()
      .mockResolvedValue({ requeued: 4 });
    const service = new EventPipelineService(
      activityWorkerService as never,
      notificationService as never,
      { ...reminderReconcileService, repairStaleScheduleReconciliation } as never,
      remindersService as never,
      analytics as never,
    );

    const result = await service.dispatchDueJobs({
      leaseOwner: 'schedule-reconciliation-worker',
      reconcileOnly: true,
      limit: 50,
    });

    expect(rpc).toHaveBeenCalledWith('claim_due_schedule_reconciliation_jobs', {
      p_limit: 50,
      p_lease_owner: 'schedule-reconciliation-worker',
      p_lease_seconds: 120,
    });
    expect(repairStaleScheduleReconciliation).toHaveBeenCalledWith({
      supabase: expect.anything(),
    });
    expect(result).toEqual(
      expect.objectContaining({ reconciliationRepair: { requeued: 4 } }),
    );
  });

  it('scopes a manual reconciliation run to the org and skips the repair pass', async () => {
    const rpc = jest.fn(async () => ({ data: [], error: null }));
    createSupabaseServiceClientMock.mockReturnValue({ rpc } as never);
    const repairStaleScheduleReconciliation = jest.fn();
    const service = new EventPipelineService(
      activityWorkerService as never,
      notificationService as never,
      { ...reminderReconcileService, repairStaleScheduleReconciliation } as never,
      remindersService as never,
      analytics as never,
    );

    await service.dispatchDueJobs({
      orgId: 'org-1',
      reconcileOnly: true,
      leaseOwner: 'admin-test',
    });

    expect(rpc).toHaveBeenCalledWith(
      'claim_due_org_schedule_reconciliation_jobs',
      expect.objectContaining({ p_org_id: 'org-1' }),
    );
    expect(repairStaleScheduleReconciliation).not.toHaveBeenCalled();
  });
});
