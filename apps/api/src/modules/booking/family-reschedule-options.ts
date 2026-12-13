import { DAY_KEYS, type DayAvailability } from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import { earliestFirstLessonAt } from './booking-notice';
import { lessonsFitTutorAvailability } from './weekly-slot-candidates';

const DAY_MS = 86_400_000;

export function familyRescheduleCandidates(input: {
  original: { startAt: Date; endAt: Date };
  now: Date;
  noticeDays: number;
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
    originalStart - 14 * DAY_MS,
    earliestFirstLessonAt(input.now, input.noticeDays, input.timezone).getTime(),
  );
  // A day past the make-up date covers timezones; each option's own date decides below.
  const to = makeUp
    ? Date.parse(`${makeUp.by}T00:00:00Z`) + 2 * DAY_MS
    : originalStart + 14 * DAY_MS;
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
      if (
        start < from ||
        start > to ||
        start <= input.now.getTime() ||
        start === originalStart
      )
        continue;
      if (makeUp && (getLocalDate(startAt, makeUp.timezone) ?? '') > makeUp.by) continue;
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
