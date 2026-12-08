import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  classroomReadyDedupeKey,
  parseClassroomReadyEvent,
  publishClassroomReadyActivity,
  type ClassroomReadyEventV1,
} from './classroom-ready-event';

jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: jest.fn().mockResolvedValue(undefined),
}));

const event: ClassroomReadyEventV1 = {
  version: 1,
  enrollmentId: 'enrollment-a',
  learningSpaceId: 'space-a',
  channelId: 'channel-a',
  scheduleId: 'schedule-a',
  title: 'Algebra with Ms Tutor',
  startAt: '2027-01-05T17:00:00.000Z',
  endAt: '2027-01-05T18:00:00.000Z',
  timezone: 'Asia/Colombo',
  recurring: true,
  actorProfileId: 'guardian-a',
  members: [
    { profileId: 'tutor-a', kind: 'educator', displayName: 'Ms Tutor' },
    { profileId: 'guardian-a', kind: 'guardian', displayName: 'Pat' },
  ],
};

describe('classroom_ready event', () => {
  it('is keyed once per enrollment', () => {
    expect(classroomReadyDedupeKey('enrollment-a')).toBe('classroom_ready:enrollment-a');
  });

  it('rejects payloads that are not version 1', () => {
    expect(() => parseClassroomReadyEvent({ ...event, version: 2 })).toThrow(
      'Invalid classroom_ready event payload',
    );
    expect(() => parseClassroomReadyEvent(null)).toThrow();
    expect(parseClassroomReadyEvent(event)).toEqual(event);
  });

  it('announces the classroom to its members as a new schedule, failing loudly for retry', async () => {
    const supabase = {} as SupabaseServiceClient;
    await publishClassroomReadyActivity(supabase, 'org-a', event);
    expect(publishActivityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-a',
        eventType: 'class.schedule.created',
        scope: { kind: 'learning_space', learningSpaceId: 'space-a' },
        audienceRules: [{ kind: 'all_in_scope' }],
        // Same key the schedule writer uses, so a classroom is announced once.
        dedupeKey: 'class.schedule.created:org-a:schedule-a',
        throwOnError: true,
        payload: expect.objectContaining({
          startAt: '2027-01-05T17:00:00.000Z',
          timezone: 'Asia/Colombo',
          enrollmentId: 'enrollment-a',
        }),
      }),
    );
  });
});
