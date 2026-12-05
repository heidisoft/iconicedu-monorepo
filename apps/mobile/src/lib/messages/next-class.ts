import type { ClassScheduleVM } from '@iconicedu/shared-types';
import { expandRecurringSchedules } from '@/components/messages/space-sessions-tab';

type ScheduleTiming = Pick<
  ClassScheduleVM,
  'startAt' | 'endAt' | 'status' | 'meetingLink'
>;

export type NextClass = {
  startAt: string;
  endAt: string;
  isLive: boolean;
  meetingLink?: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The class happening now, otherwise the soonest upcoming one. Cancelled
 * sessions are skipped. Returns null when nothing is live or upcoming.
 */
export function findNextClass(
  schedules: readonly ScheduleTiming[],
  now: number = Date.now(),
): NextClass | null {
  let next: NextClass | null = null;
  let nextStart = Infinity;
  for (const schedule of schedules) {
    if (schedule.status === 'cancelled') continue;
    const start = Date.parse(schedule.startAt);
    const end = Date.parse(schedule.endAt);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= now) continue;
    const meeting = schedule.meetingLink ? { meetingLink: schedule.meetingLink } : {};
    if (start <= now) {
      return {
        startAt: schedule.startAt,
        endAt: schedule.endAt,
        isLive: true,
        ...meeting,
      };
    }
    if (start < nextStart) {
      nextStart = start;
      next = {
        startAt: schedule.startAt,
        endAt: schedule.endAt,
        isLive: false,
        ...meeting,
      };
    }
  }
  return next;
}

/** How far ahead to look for the next occurrence of a recurring class. */
const LOOKAHEAD_DAYS = 120;

/**
 * `findNextClass` over a classroom's raw schedules. Recurring series arrive
 * as one row whose `startAt` is the first class, so they are expanded into
 * occurrences first, the same way the Sessions tab does (including its range
 * start, so `count`-limited series agree with that tab).
 */
export function findNextClassInSchedules(
  schedules: readonly ClassScheduleVM[],
  now: number = Date.now(),
): NextClass | null {
  if (!schedules.length) return null;
  const today = new Date(now);
  const rangeStart = new Date(today.getFullYear() - 1, today.getMonth(), 1);
  const rangeEnd = new Date(now + LOOKAHEAD_DAYS * DAY_MS);
  return findNextClass(
    expandRecurringSchedules([...schedules], rangeStart, rangeEnd),
    now,
  );
}

function startOfDay(time: number) {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * "Today 4:00 PM", "Tomorrow 9:30 AM", "Thu 4:00 PM" within the coming week,
 * otherwise "Dec 12 4:00 PM" — in the viewer's own time zone.
 */
export function formatNextClassTime(startAt: string, now: number = Date.now()): string {
  const start = new Date(startAt);
  const time = start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((startOfDay(start.getTime()) - startOfDay(now)) / DAY_MS);
  if (days <= 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days < 7) {
    return `${start.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
  }
  return `${start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${time}`;
}
