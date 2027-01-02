import { expandRecurringEvents } from '@iconicedu/live-sessions-core';
import type { ClassScheduleVM } from '@iconicedu/shared-types';

interface Interval {
  startAt: string;
  endAt: string;
}

interface CoverageInput {
  candidate: ClassScheduleVM;
  horizonEnd: Date;
  /** Existing tutor and learner schedules already scoped by the caller. */
  occupiedSchedules: ClassScheduleVM[];
  holdsAndBlocks: Interval[];
  closures: Interval[];
}

function overlaps(left: Interval, right: Interval) {
  return (
    Date.parse(left.startAt) < Date.parse(right.endAt) &&
    Date.parse(right.startAt) < Date.parse(left.endAt)
  );
}

/** Checks all occurrences offered with one candidate slot. The hold writer rechecks under lock. */
export function checkWeeklySlotCoverage(input: CoverageInput) {
  const { candidate, horizonEnd, occupiedSchedules, closures, holdsAndBlocks } = input;
  const start = new Date(candidate.startAt);
  const timezone = candidate.timezone ?? candidate.recurrence?.rule.timezone ?? 'UTC';
  const occurrences = expandRecurringEvents([candidate], start, horizonEnd, timezone)
    .filter(
      (event) =>
        event.status !== 'cancelled' &&
        Date.parse(event.startAt) >= start.getTime() &&
        Date.parse(event.startAt) <= horizonEnd.getTime(),
    )
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  if (!occurrences.length) return null;

  // Include the preceding day for bookings that cross midnight into the first lesson.
  const lastEnd = new Date(occurrences[occurrences.length - 1]!.endAt);
  const busy = expandRecurringEvents(
    occupiedSchedules,
    new Date(start.getTime() - 48 * 60 * 60 * 1000),
    lastEnd,
    timezone,
  ).filter((event) => event.status !== 'cancelled');
  const lessons: Interval[] = [];
  const skippedForClosure: Interval[] = [];
  for (const { startAt, endAt } of occurrences) {
    const interval = { startAt, endAt };
    if (closures.some((closure) => overlaps(interval, closure))) {
      skippedForClosure.push(interval);
      continue;
    }
    if (
      busy.some((event) => overlaps(interval, event)) ||
      holdsAndBlocks.some((hold) => overlaps(interval, hold))
    )
      return null;
    lessons.push(interval);
  }
  return lessons.length ? { lessons, skippedForClosure } : null;
}
