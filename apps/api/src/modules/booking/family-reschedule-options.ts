import { DAY_KEYS, type DayAvailability } from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import { lessonsFitTutorAvailability } from './weekly-slot-candidates';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const QUARTER_HOUR_MS = HOUR_MS / 4;
/** A lesson moves at most this far from its time, either way. */
const MOVE_WINDOW_MS = 14 * DAY_MS;

/** Platform default, matching the column default on `tutoring_class_offerings`. */
export const DEFAULT_FAMILY_MOVE_NOTICE_HOURS = 24;

export function familyRescheduleCandidates(input: {
  original: { startAt: Date; endAt: Date };
  now: Date;
  /** Hours from now before the earliest new time. */
  noticeHours: number;
  timezone: string;
  availability: DayAvailability;
  /** A cancelled lesson's make-up window (#370): its last date and the timezone it is counted in. */
  makeUp?: { by: string; timezone: string };
}) {
  const originalStart = input.original.startAt.getTime();
  const duration = input.original.endAt.getTime() - originalStart;
  const { makeUp } = input;
  if (duration <= 0 || (!makeUp && originalStart <= input.now.getTime())) return [];
  const from = Math.max(
    originalStart - MOVE_WINDOW_MS,
    input.now.getTime() + Math.max(0, input.noticeHours) * HOUR_MS,
  );
  // A day past the make-up date covers timezones; each option's own date decides below.
  const to = makeUp
    ? Date.parse(`${makeUp.by}T00:00:00Z`) + 2 * DAY_MS
    : originalStart + MOVE_WINDOW_MS;
  if (from > to) return [];
  return hourlyCandidates({
    from,
    to,
    duration,
    now: input.now,
    timezone: input.timezone,
    availability: input.availability,
    keep: (startAt, start) =>
      start !== originalStart &&
      !(makeUp && (getLocalDate(startAt, makeUp.timezone) ?? '') > makeUp.by),
  });
}

/** How far ahead a family can book a one-off extra lesson (ADR-025). */
export const EXTRA_LESSON_WINDOW_DAYS = 28;

/**
 * Times for a one-off extra lesson (ADR-025): on the hour in the tutor's weekly
 * hours, from the move notice ahead to four weeks out, the class's length long.
 */
export function extraLessonCandidates(input: {
  durationMinutes: number;
  now: Date;
  noticeHours: number;
  timezone: string;
  availability: DayAvailability;
  /** The class ends: no extra lesson from this instant. */
  endsAt?: Date | null;
  /** How far ahead; four weeks unless a tutor option says otherwise (ADR-032). */
  windowDays?: number;
}) {
  const duration = input.durationMinutes * 60_000;
  if (duration <= 0) return [];
  const from = input.now.getTime() + Math.max(0, input.noticeHours) * HOUR_MS;
  const to = Math.min(
    input.now.getTime() + (input.windowDays ?? EXTRA_LESSON_WINDOW_DAYS) * DAY_MS,
    input.endsAt ? input.endsAt.getTime() - duration : Number.POSITIVE_INFINITY,
  );
  return hourlyCandidates({
    from,
    to,
    duration,
    now: input.now,
    timezone: input.timezone,
    availability: input.availability,
  });
}

/** Lesson starts on the tutor's open hours between two instants. */
function hourlyCandidates(input: {
  from: number;
  to: number;
  duration: number;
  now: Date;
  timezone: string;
  availability: DayAvailability;
  keep?: (startAt: string, start: number) => boolean;
}) {
  const { from, to, duration } = input;
  if (from > to) return [];
  const firstDay = getLocalDate(new Date(from).toISOString(), input.timezone);
  const lastDay = getLocalDate(new Date(to).toISOString(), input.timezone);
  if (!firstDay || !lastDay) return [];

  const options = [];
  const day = new Date(`${firstDay}T00:00:00Z`);
  for (
    ;
    day.toISOString().slice(0, 10) <= lastDay;
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    const date = day.toISOString().slice(0, 10);
    const weekday = DAY_KEYS[(day.getUTCDay() + 6) % 7]!;
    for (const hour of input.availability[weekday]) {
      const time = `${String(hour).padStart(2, '0')}:00`;
      const startAt = toUtcFromLocal(date, time, input.timezone);
      if (!startAt || getLocalTime(startAt, input.timezone) !== time) continue;
      const start = Date.parse(startAt);
      if (start < from || start > to || start <= input.now.getTime()) continue;
      if (input.keep && !input.keep(startAt, start)) continue;
      const option = { startAt, endAt: new Date(start + duration).toISOString() };
      if (
        lessonsFitTutorAvailability(
          [option],
          input.timezone,
          input.availability,
          duration / 60_000,
        )
      ) {
        options.push(option);
      }
    }
  }
  return options.sort(
    (left, right) => Date.parse(left.startAt) - Date.parse(right.startAt),
  );
}

/** True when every clock hour the lesson touches is one the tutor marked available. */
export function isWithinWeeklyHours(
  lesson: { startAt: Date; endAt: Date },
  timezone: string,
  availability: DayAvailability,
) {
  const end = lesson.endAt.getTime();
  // Quarter-hour steps meet every local clock hour, in any timezone and across DST.
  const isOpen = (instant: number) => {
    const iso = new Date(instant).toISOString();
    const date = getLocalDate(iso, timezone);
    const time = getLocalTime(iso, timezone);
    if (!date || !time) return false;
    const weekday = DAY_KEYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;
    return availability[weekday].includes(Number(time.slice(0, 2)));
  };
  for (let at = lesson.startAt.getTime(); at < end; at += QUARTER_HOUR_MS)
    if (!isOpen(at)) return false;
  return isOpen(end - 1);
}

/**
 * Why a tutor can't move a lesson to a time they picked, apart from anyone being
 * busy then; null when they can. Their weekly hours are not a reason.
 */
export function tutorMoveRefusal(input: {
  original: { startAt: Date };
  startAt: Date;
  now: Date;
  noticeHours: number;
}): string | null {
  const start = input.startAt.getTime();
  const originalStart = input.original.startAt.getTime();
  const now = input.now.getTime();
  if (originalStart <= now) return 'This lesson has already started';
  if (start <= now) return 'Choose a time in the future.';
  if (start === originalStart) return 'The lesson is already at this time.';
  const notice = Math.max(0, input.noticeHours);
  if (start < now + notice * HOUR_MS)
    return `Choose a time at least ${notice} ${notice === 1 ? 'hour' : 'hours'} from now.`;
  if (Math.abs(start - originalStart) > MOVE_WINDOW_MS)
    return 'Choose a time within 14 days of the lesson.';
  return null;
}
