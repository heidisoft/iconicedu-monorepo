import { getLocalDate, getLocalTime } from './time';

/** ADR-042 §7: how open lesson times are laid out, a week of days at a time. */
export type DayPeriod = 'morning' | 'afternoon' | 'evening' | 'late';

export interface DayTimes<T> {
  /** YYYY-MM-DD in the display timezone. */
  date: string;
  /** "Tue" */
  weekday: string;
  /** "5" */
  dayOfMonth: string;
  /** "Today", "Tomorrow" or "Tue, Jan 5" */
  label: string;
  items: T[];
  periods: Array<{ period: DayPeriod; label: string; items: T[] }>;
}

export const DAYS_SHOWN = 7;

const PERIODS: ReadonlyArray<{ period: DayPeriod; label: string }> = [
  { period: 'morning', label: 'Morning' },
  { period: 'afternoon', label: 'Afternoon' },
  { period: 'evening', label: 'Evening' },
  // Rare for a lesson, so it comes last.
  { period: 'late', label: 'Late night' },
];

function periodOf(time: string): DayPeriod {
  const hour = Number(time.slice(0, 2));
  if (hour < 5 || hour >= 22) return 'late';
  if (hour < 12) return 'morning';
  return hour < 17 ? 'afternoon' : 'evening';
}

export function addDaysToDate(date: string, days: number) {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** The date of a weekday ("TU") within the seven days from `start`. */
export function dateOfWeekday(start: string, weekday: string) {
  const first = new Date(`${start}T12:00:00Z`).getUTCDay();
  return addDaysToDate(start, (WEEKDAYS.indexOf(weekday) - first + 7) % 7);
}

const isoOf = (value: string) => new Date(value).toISOString();
const dateIn = (value: string, timeZone: string) =>
  getLocalDate(isoOf(value), timeZone) ?? isoOf(value).slice(0, 10);

/** Seven days in a row from `from`, each with its open times in order. */
export function daysOfTimes<T extends { startAt: string }>(
  items: readonly T[],
  options: { from: string; today: string; timeZone: string; locale?: string },
): DayTimes<T>[] {
  const { from, today, timeZone, locale } = options;
  const byDate = new Map<string, T[]>();
  const sorted = [...items].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  for (const item of sorted) {
    const date = dateIn(item.startAt, timeZone);
    byDate.set(date, [...(byDate.get(date) ?? []), item]);
  }
  const tomorrow = addDaysToDate(today, 1);
  return Array.from({ length: DAYS_SHOWN }, (_, index) => {
    const date = addDaysToDate(from, index);
    const noon = new Date(`${date}T12:00:00Z`);
    const part = (format: Intl.DateTimeFormatOptions) =>
      noon.toLocaleDateString(locale, { ...format, timeZone: 'UTC' });
    const dayItems = byDate.get(date) ?? [];
    return {
      date,
      weekday: part({ weekday: 'short' }),
      dayOfMonth: String(noon.getUTCDate()),
      label:
        date === today
          ? 'Today'
          : date === tomorrow
            ? 'Tomorrow'
            : part({ weekday: 'short', month: 'short', day: 'numeric' }),
      items: dayItems,
      periods: PERIODS.map(({ period, label }) => ({
        period,
        label,
        items: dayItems.filter(
          (item) =>
            periodOf(getLocalTime(isoOf(item.startAt), timeZone) ?? '12:00') === period,
        ),
      })).filter((group) => group.items.length > 0),
    };
  });
}

/** How many weeks of days the times cover, and the first week with one in it. */
export function weeksOfTimes(
  items: ReadonlyArray<{ startAt: string }>,
  options: { today: string; timeZone: string },
): { count: number; first: number } {
  const start = Date.parse(`${options.today}T12:00:00Z`);
  const weeks = items.map((item) =>
    Math.max(
      0,
      Math.floor(
        (Date.parse(`${dateIn(item.startAt, options.timeZone)}T12:00:00Z`) - start) /
          (DAYS_SHOWN * 86_400_000),
      ),
    ),
  );
  if (!weeks.length) return { count: 1, first: 0 };
  return { count: Math.max(...weeks) + 1, first: Math.min(...weeks) };
}
