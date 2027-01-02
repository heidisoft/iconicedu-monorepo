import { ForbiddenException } from '@nestjs/common';
import type { OrgAccessVM } from '@iconicedu/shared-types';

/** How far back attendance is shown for every class, and changed without approving attendance. */
export const ANYONE_CHANGES_MONTHS = 3;

/** The same day three months earlier, or that month's last day. */
export function attendanceWindowStart(now: Date) {
  const earliest = new Date(now);
  earliest.setUTCDate(1);
  earliest.setUTCMonth(earliest.getUTCMonth() - ANYONE_CHANGES_MONTHS);
  const lastDay = new Date(
    Date.UTC(earliest.getUTCFullYear(), earliest.getUTCMonth() + 1, 0),
  ).getUTCDate();
  earliest.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  return earliest;
}

/**
 * An older session is probably on a bill or in a tutor's pay already, so changing it is
 * left to staff who approve attendance (ADR-044).
 */
export function assertMayChangeSession(
  access: OrgAccessVM,
  sessionEndAt: string | Date,
  now = new Date(),
) {
  if (
    new Date(sessionEndAt) < attendanceWindowStart(now) &&
    !access.permissions.includes('classrooms.approve_attendance')
  )
    throw new ForbiddenException(
      'Changing a session older than three months needs Approve attendance.',
    );
}
