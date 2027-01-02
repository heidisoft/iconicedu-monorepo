import type { TutorAwayPeriodVM } from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';

/** What the API said went wrong, when it is fit to show. */
export function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 && error.message
    ? error.message
    : fallback;
}

export function formatInZone(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso));
}

/** A start and end, naming the day once when both are on it. */
export function formatRangeInZone(startAt: string, endAt: string, timeZone: string) {
  const end = new Date(endAt);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone });
  const until =
    day.format(new Date(startAt)) === day.format(end)
      ? new Intl.DateTimeFormat(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          timeZone,
        }).format(end)
      : formatInZone(endAt, timeZone);
  return `${formatInZone(startAt, timeZone)} to ${until}`;
}

/** A calendar date in words, such as "Mon, Jan 4, 2027". */
export function formatDay(date: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** When an away period runs, on one line. */
export function describeAway(period: TutorAwayPeriodVM) {
  const { allDay, startDate, endDate, startTime, endTime } = period;
  const sameDay = startDate === endDate;
  if (allDay) {
    return sameDay
      ? `${formatDay(startDate)} (all day)`
      : `${formatDay(startDate)} to ${formatDay(endDate)} (all day)`;
  }
  return `${formatDay(startDate)}, ${startTime} to ${
    sameDay ? '' : `${formatDay(endDate)}, `
  }${endTime}`;
}

/** Times under the day they fall on, on this device, in the order given. */
export function groupByDay<T>(times: readonly T[], startOf: (time: T) => string) {
  const days = new Map<string, { label: string; times: T[] }>();
  for (const time of times) {
    const start = new Date(startOf(time));
    const key = start.toDateString();
    const day = days.get(key) ?? {
      label: start.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      }),
      times: [],
    };
    day.times.push(time);
    days.set(key, day);
  }
  return [...days.values()];
}
