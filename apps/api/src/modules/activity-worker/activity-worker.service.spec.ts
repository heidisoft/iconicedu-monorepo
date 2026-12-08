import type { EventPipelineJobRow } from '@iconicedu/shared-types';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { publishClassroomReadyActivity } from '@iconicedu/api/modules/booking/classroom-ready-event';
import { ActivityWorkerService } from './activity-worker.service';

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
