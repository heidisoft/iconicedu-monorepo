import type { LessonChangeResultVM } from '@iconicedu/shared-types';
import type {
  CancelSessionActionInput,
  EditSessionActionInput,
} from '@iconicedu/ui-web/components/class-schedule/session-action-types';
import { cancelClassScheduleSessionAction } from '@iconicedu/web/app/actions/cancel-class-schedule-session';
import { splitClassScheduleSessionAction } from '@iconicedu/web/app/actions/split-class-schedule-session';
import { updateClassScheduleSessionAction } from '@iconicedu/web/app/actions/update-class-schedule-session';
import type { LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';

/** One session of a schedule, by its original start. */
export type SessionTarget = {
  orgSlug: string;
  scheduleId: string;
  occurrenceKey: string;
};

const cancelMessage = (result: LessonChangeResultVM) =>
  result.billable
    ? 'Lesson cancelled. The family is still charged for it.'
    : 'Lesson cancelled. The family isn’t charged.';

/**
 * Staff cancel a session, from the calendar or a session tile. A booked lesson goes
 * through its booking, which settles the family's billing and takes it off the calendar.
 */
export async function cancelStaffSession(
  { orgSlug, scheduleId, occurrenceKey }: SessionTarget,
  { reason, booking, scope = 'occurrence' }: CancelSessionActionInput,
  staffCancel: LessonsApi['staffCancel'],
) {
  if (!booking) {
    const result = await cancelClassScheduleSessionAction({
      orgSlug,
      scheduleId,
      occurrenceKey,
      reason,
      scope,
    });
    // A series has no single result to show; the refresh takes it off the calendar.
    if (scope === 'thisAndFollowing')
      return { message: 'This and following sessions cancelled.' };
    if (scope === 'all') return { message: 'All upcoming sessions cancelled.' };
    return { message: 'Session cancelled.', result };
  }
  const trimmed = reason?.trim() ?? '';
  const cancelled = await staffCancel(booking.enrollmentId, {
    occurrenceKey: new Date(occurrenceKey).toISOString(),
    cancelledBy: booking.cancelledBy,
    reason: trimmed,
    operationKey: booking.operationKey,
    ...(booking.expectedBillable === undefined
      ? {}
      : { expectedBillable: booking.expectedBillable }),
  });
  return {
    message: cancelMessage(cancelled),
    result: { scheduleId, occurrenceKey, reason: trimmed, mode: 'recurring' as const },
  };
}

/** Staff move one session, this and the following ones, or the whole series. */
export async function editStaffSession(
  target: SessionTarget,
  { scope, ...input }: EditSessionActionInput,
) {
  if (scope === 'thisAndFollowing') {
    const split = await splitClassScheduleSessionAction({ ...target, ...input });
    if ('requiresConfirmation' in split) return { confirm: split };
    // The series is two schedules now, so there is no single result to show.
    return { message: 'This and following sessions updated.' };
  }
  const result = await updateClassScheduleSessionAction({
    ...target,
    ...input,
    scope: scope === 'all' ? 'all' : 'occurrence',
  });
  if ('requiresConfirmation' in result) return { confirm: result };
  if (scope === 'all') return { message: 'All upcoming sessions updated.' };
  return { message: 'Session updated.', result };
}
