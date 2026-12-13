import type { EventPipelineJobRow } from '@iconicedu/shared-types';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { publishClassroomReadyActivity } from '@iconicedu/api/modules/booking/classroom-ready-event';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { ActivityWorkerService } from './activity-worker.service';

jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  ...jest.requireActual('@iconicedu/api/lib/activity-feed/activity-publisher'),
  publishActivityEvent: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@iconicedu/api/modules/booking/classroom-ready-event', () => ({
  ...jest.requireActual('@iconicedu/api/modules/booking/classroom-ready-event'),
  publishClassroomReadyActivity: jest.fn().mockResolvedValue(undefined),
}));

describe('ActivityWorkerService classroom_ready', () => {
  const readyEvent = {
    version: 1,
    enrollmentId: 'enrollment-a',
    learningSpaceId: 'space-a',
    channelId: 'channel-a',
    scheduleId: 'schedule-a',
    title: 'Algebra',
    startAt: '2027-01-05T17:00:00.000Z',
    endAt: '2027-01-05T18:00:00.000Z',
    timezone: 'UTC',
    recurring: true,
    actorProfileId: 'guardian-a',
    members: [],
  };

  it('publishes the classroom-ready activity from the outbox job payload', async () => {
    const job = {
      id: 'job-a',
      org_id: 'org-a',
      job_kind: 'activity.generate',
      source_kind: 'classroom_ready',
      source_id: 'enrollment-a',
      payload: {
        eventKind: 'classroom_ready',
        sourceKind: 'classroom_ready',
        payload: readyEvent,
      },
    } as unknown as EventPipelineJobRow;
    const supabase = {} as SupabaseServiceClient;

    await new ActivityWorkerService().processEventPipelineGenerationJob(job, supabase);

    expect(publishClassroomReadyActivity).toHaveBeenCalledWith(
      supabase,
      'org-a',
      readyEvent,
    );
  });

  it('fails the job for a malformed event so the pipeline retries or dead-letters it', async () => {
    const job = {
      id: 'job-b',
      org_id: 'org-a',
      job_kind: 'activity.generate',
      source_kind: 'classroom_ready',
      payload: { sourceKind: 'classroom_ready', payload: { version: 9 } },
    } as unknown as EventPipelineJobRow;
    await expect(
      new ActivityWorkerService().processEventPipelineGenerationJob(
        job,
        {} as SupabaseServiceClient,
      ),
    ).rejects.toThrow('Invalid classroom_ready event payload');
  });
});

describe('ActivityWorkerService session_cancel', () => {
  const original = '2027-01-05T17:00:00.000Z';
  const rows: Record<string, unknown> = {
    class_schedule_recurrence_exceptions: {
      id: 'exception-a',
      recurrence_id: 'recurrence-a',
      occurrence_key: original,
      reason: 'Lesson skipped by the family',
      suppress_notifications: false,
    },
    class_schedule_recurrence: { schedule_id: 'schedule-a' },
    class_schedules: {
      id: 'schedule-a',
      title: 'Algebra',
      start_at: original,
      timezone: 'UTC',
      source_learning_space_id: 'space-a',
      source_channel_id: 'channel-a',
    },
  };
  const supabase = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        returns: async () => ({ data: [], error: null }),
      };
      return query;
    },
  } as unknown as SupabaseServiceClient;

  it.each([
    ['its scheduled time', undefined, original],
    ['the time it had been moved to', '2027-01-08T17:00:00.000Z', undefined],
  ])('announces a cancelled lesson at %s', async (_name, movedTo, expected) => {
    const job = {
      id: 'job-c',
      org_id: 'org-a',
      job_kind: 'activity.generate',
      source_kind: 'session_cancel',
      source_id: 'exception-a',
      payload: {
        sourceKind: 'session_cancel',
        payload: { exceptionId: 'exception-a', ...(movedTo ? { startAt: movedTo } : {}) },
      },
    } as unknown as EventPipelineJobRow;
    await new ActivityWorkerService().processEventPipelineGenerationJob(job, supabase);
    expect(publishActivityEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: 'class.session.canceled',
        payload: expect.objectContaining({
          startAt: movedTo ?? expected,
          canceledStartAt: movedTo ?? expected,
          occurrenceStart: original,
        }),
      }),
    );
  });
});
