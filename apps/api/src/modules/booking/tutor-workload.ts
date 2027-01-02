import { getLocalDate } from '@iconicedu/utils';

interface Interval {
  startAt: string;
  endAt: string;
}

/** The tutor-local Monday that starts the week containing `startAt`. */
export function tutorWeekOf(startAt: string, tutorTimezone: string) {
  const local = getLocalDate(startAt, tutorTimezone);
  if (!local) return null;
  const day = new Date(`${local}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function minutesOf(interval: Interval) {
  return Math.max(
    0,
    (Date.parse(interval.endAt) - Date.parse(interval.startAt)) / 60_000,
  );
}

/** Teaching minutes per tutor-local week. The same lesson seen twice counts once. */
export function teachingMinutesByWeek(
  intervals: readonly Interval[],
  tutorTimezone: string,
) {
  const seen = new Set<string>();
  const byWeek = new Map<string, number>();
  for (const interval of intervals) {
    const key = `${interval.startAt}|${interval.endAt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const week = tutorWeekOf(interval.startAt, tutorTimezone);
    if (!week) continue;
    byWeek.set(week, (byWeek.get(week) ?? 0) + minutesOf(interval));
  }
  return byWeek;
}

/**
 * Whether booking `lessons` keeps the tutor within the weekly hours they said
 * they can teach (`educator_availabilities.weekly_commitment`). Every week the
 * new lessons fall in must stay at or under the commitment. A commitment of 0
 * or none means the tutor has not set one, and nothing is capped.
 */
export function fitsWeeklyCommitment(input: {
  lessons: readonly Interval[];
  tutorTimezone: string;
  weeklyCommitmentHours: number | null;
  teaching: readonly Interval[];
}) {
  const cap = input.weeklyCommitmentHours;
  if (!cap || cap <= 0) return true;
  const booked = teachingMinutesByWeek(input.teaching, input.tutorTimezone);
  const added = teachingMinutesByWeek(input.lessons, input.tutorTimezone);
  for (const [week, minutes] of added) {
    if ((booked.get(week) ?? 0) + minutes > cap * 60) return false;
  }
  return true;
}
