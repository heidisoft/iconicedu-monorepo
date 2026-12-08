import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import type { ParticipantRowInput } from '@iconicedu/api/modules/schedules/dto';

/** The outbox event kind written when a booked classroom becomes usable. */
export const CLASSROOM_READY_EVENT_KIND = 'classroom_ready';

/**
 * Version 1 of the `classroom_ready` event (TASK-039). Provisioning writes it to
 * `event_outbox` in the same transaction that marks the enrollment provisioned,
 * so it exists exactly when the classroom and its schedule do. Subscribers read
 * it from the event pipeline; add fields, never repurpose them.
 */
export interface ClassroomReadyEventV1 {
  version: 1;
  enrollmentId: string;
  learningSpaceId: string;
  channelId: string;
  scheduleId: string;
  title: string;
  /** The first lesson, and the tutor's timezone the weekly time is anchored in. */
  startAt: string;
  endAt: string;
  timezone: string;
  recurring: boolean;
  actorProfileId: string;
  members: ParticipantRowInput[];
}

export function classroomReadyDedupeKey(enrollmentId: string) {
  return `${CLASSROOM_READY_EVENT_KIND}:${enrollmentId}`;
}

export function parseClassroomReadyEvent(value: unknown): ClassroomReadyEventV1 {
  const event = value as Partial<ClassroomReadyEventV1> | null;
  if (
    !event ||
    event.version !== 1 ||
    typeof event.learningSpaceId !== 'string' ||
    typeof event.scheduleId !== 'string' ||
    typeof event.startAt !== 'string' ||
    !Array.isArray(event.members)
  ) {
    throw new Error('Invalid classroom_ready event payload');
  }
  return event as ClassroomReadyEventV1;
}

/**
 * Tells the tutor and the family their classroom is ready, with the first lesson
 * date. It reuses the `class.schedule.created` activity, which already renders,
 * pushes and emails in each recipient's own timezone, so the tutor sees the
 * time in theirs. The dedupe key matches the one the schedule writer uses, so a
 * classroom is never announced twice.
 */
export async function publishClassroomReadyActivity(
  supabase: SupabaseServiceClient,
  orgId: string,
  event: ClassroomReadyEventV1,
) {
  await publishActivityEvent({
    supabase,
    orgId,
    eventType: 'class.schedule.created',
    emitterLabel: 'booking.classroom_ready',
    sourceKind: 'profile',
    actorProfileId: event.actorProfileId,
    scope: { kind: 'learning_space', learningSpaceId: event.learningSpaceId },
    objectRef: { kind: 'schedule', id: event.scheduleId },
    targetRef: { kind: 'learning_space', id: event.learningSpaceId },
    audienceRules: [{ kind: 'all_in_scope' }],
    payload: {
      learningSpaceId: event.learningSpaceId,
      channelId: event.channelId,
      scheduleId: event.scheduleId,
      enrollmentId: event.enrollmentId,
      title: event.title,
      learningSpaceTitle: event.title,
      channelRouteKind: 'space',
      startAt: event.startAt,
      endAt: event.endAt,
      timezone: event.timezone,
      recurrenceUntil: null,
      until: null,
      members: event.members.map((member) => ({
        profileId: member.profileId,
        displayName: member.displayName,
        avatarUrl: member.avatarUrl,
        themeKey: member.themeKey,
        role: member.kind,
        kind: member.kind,
      })),
    },
    dedupeKey: `class.schedule.created:${orgId}:${event.scheduleId}`,
    throwOnError: true,
    createdBy: event.actorProfileId,
  });
}
