import {
  getLocalDate,
  getLocalTime,
  isValidTimezone,
  toUtcFromLocal,
} from '@iconicedu/utils';

/**
 * How lessons are dated and timed wherever they can be changed. Times are
 * shown in the viewer's display timezone (their profile's, as the calendar and
 * classroom show them), or the browser's when none is known.
 */
function zoneOf(timeZone?: string | null) {
  return timeZone && isValidTimezone(timeZone)
    ? timeZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function dayKey(iso: string, timeZone?: string | null) {
  return getLocalDate(new Date(iso).toISOString(), zoneOf(timeZone)) ?? iso.slice(0, 10);
}

function nextDay(date: string) {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export function formatLessonDay(iso: string, now = new Date(), timeZone?: string | null) {
  const day = dayKey(iso, timeZone);
  const today = dayKey(now.toISOString(), timeZone);
  if (day === today) return 'Today';
  if (day === nextDay(today)) return 'Tomorrow';
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: zoneOf(timeZone),
  });
}

export function formatLessonTime(iso: string, timeZone?: string | null) {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: zoneOf(timeZone),
  });
}

/** "Mon, Jan 11 · 4:00 PM", for a lesson named on its own. */
export function formatLessonMoment(
  iso: string,
  now = new Date(),
  timeZone?: string | null,
) {
  return `${formatLessonDay(iso, now, timeZone)} · ${formatLessonTime(iso, timeZone)}`;
}

/** The instant of a date (YYYY-MM-DD) and time (HH:mm) in the display timezone; null when it has none. */
export function lessonInstant(date: string, time: string, timeZone?: string | null) {
  if (!date || !time) return null;
  const iso = toUtcFromLocal(date, time, zoneOf(timeZone));
  // Clocks going forward skip an hour: that time isn't on this day.
  return iso && getLocalTime(iso, zoneOf(timeZone)) === time ? iso : null;
}

/** Items in order, grouped by their day in the display timezone. */
export function groupByDay<T extends { startAt: string }>(
  items: T[],
  now = new Date(),
  timeZone?: string | null,
) {
  const groups: Array<{ key: string; label: string; items: T[] }> = [];
  for (const item of [...items].sort((a, b) => a.startAt.localeCompare(b.startAt))) {
    const key = dayKey(item.startAt, timeZone);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.items.push(item);
    else
      groups.push({
        key,
        label: formatLessonDay(item.startAt, now, timeZone),
        items: [item],
      });
  }
  return groups;
}
