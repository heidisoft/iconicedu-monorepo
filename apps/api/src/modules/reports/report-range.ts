import { BadRequestException } from '@nestjs/common';
import {
  REPORT_MAX_DAYS,
  type ReportBucket,
  type ReportPreset,
  type ReportQuery,
} from '@iconicedu/shared-types';
import { toUtcFromLocal } from '@iconicedu/utils';

/** Days, weeks and comparison periods for reports. Dates are YYYY-MM-DD, local to the org. */

const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
const PRESET_DAYS = { '7d': 7, '30d': 30, '90d': 90, '12m': 365 } as const;

export interface ReportRange {
  /** Both ends included. */
  from: string;
  to: string;
  /** The same number of days, straight before. */
  previousFrom: string;
  previousTo: string;
  bucket: ReportBucket;
}

/** The range as instants: `[previousFrom, until)`, never past now. */
export interface ReportInstants {
  previousFrom: Date;
  from: Date;
  until: Date;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
  );
}

/** Rejects dates that look right but don't exist, such as 2026-02-30. */
function checkDate(value: string, name: string): string {
  const time = Date.parse(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  )
    throw new BadRequestException(`The ${name} date isn’t a real date.`);
  return value;
}

function bucketFor(days: number): ReportBucket {
  if (days <= 31) return 'day';
  return days <= 186 ? 'week' : 'month';
}

function presetDates(preset: ReportPreset, today: string): { from: string; to: string } {
  const monthStart = `${today.slice(0, 7)}-01`;
  if (preset === 'this_month') return { from: monthStart, to: today };
  if (preset === 'last_month') {
    const to = addDays(monthStart, -1);
    return { from: `${to.slice(0, 7)}-01`, to };
  }
  return { from: addDays(today, 1 - PRESET_DAYS[preset]), to: today };
}

/**
 * The last 30 days by default. A range that runs past today ends today, so the
 * comparison is with the same number of days and not with a whole month.
 */
export function resolveReportRange(
  asked: Pick<ReportQuery, 'range' | 'from' | 'to'>,
  today: string,
): ReportRange {
  const query = asked.range ? presetDates(asked.range, today) : asked;
  const end = query.to ? checkDate(query.to, 'end') : today;
  const to = end > today ? today : end;
  const from = query.from
    ? checkDate(query.from, 'start')
    : addDays(to, 1 - DEFAULT_DAYS);
  if (from > today) throw new BadRequestException('Choose a start date up to today.');
  if (from > to)
    throw new BadRequestException('The start date must not be after the end date.');
  const days = daysBetween(from, to) + 1;
  if (days > REPORT_MAX_DAYS)
    throw new BadRequestException('Choose a range of at most a year.');
  return {
    from,
    to,
    previousFrom: addDays(from, -days),
    previousTo: addDays(from, -1),
    bucket: bucketFor(days),
  };
}

export function reportInstants(
  range: ReportRange,
  timezone: string,
  now: Date,
): ReportInstants {
  const at = (date: string) =>
    new Date(toUtcFromLocal(date, '00:00', timezone) ?? `${date}T00:00:00Z`);
  const end = at(addDays(range.to, 1));
  return {
    previousFrom: at(range.previousFrom),
    from: at(range.from),
    until: end < now ? end : now,
  };
}

/** The first day of the bucket a date falls in; weeks start on Monday. */
export function bucketOf(date: string, bucket: ReportBucket): string {
  if (bucket === 'day') return date;
  if (bucket === 'month') return `${date.slice(0, 7)}-01`;
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
}

/** Every bucket in the range, so a quiet week shows as zero rather than a gap. */
export function bucketKeys(range: ReportRange): string[] {
  const keys: string[] = [];
  for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
    const key = bucketOf(date, range.bucket);
    if (keys[keys.length - 1] !== key) keys.push(key);
  }
  return keys;
}

export const inCurrent = (range: ReportRange, date: string | null): date is string =>
  date !== null && date >= range.from && date <= range.to;

export const inPrevious = (range: ReportRange, date: string | null): date is string =>
  date !== null && date >= range.previousFrom && date <= range.previousTo;
