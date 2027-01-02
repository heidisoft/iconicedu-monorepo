import type { ReportBucket, ReportFormat, ReportMetricVM } from '@iconicedu/shared-types';
import { currencyMinorDigits, formatMinorMoney, minorToMajor } from '@iconicedu/utils';

const LOCALE = 'en-US';

const number = (value: number, digits = 0) =>
  value.toLocaleString(LOCALE, { maximumFractionDigits: digits });

const date = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString(LOCALE, {
    ...options,
    timeZone: 'UTC',
  });

export const formatDate = (value: string) =>
  date(value, { day: 'numeric', month: 'short', year: 'numeric' });

export function formatValue(
  value: string | number | null,
  format: ReportFormat,
  currency: string | null,
): string {
  if (value === null || value === '') return '–';
  if (format === 'date') return formatDate(String(value));
  if (typeof value === 'string') return value;
  switch (format) {
    case 'money':
      return currency ? formatMinorMoney(value, currency, LOCALE) : number(value);
    case 'percent':
      return `${number(value, 1)}%`;
    case 'hours':
      return `${number(value, 1)} h`;
    case 'rating':
      return value.toFixed(1);
    default:
      return number(value);
  }
}

/** Short enough for an axis: $1.2K, 40%. */
export function formatAxis(
  value: number,
  format: ReportFormat,
  currency: string | null,
): string {
  if (format === 'percent') return `${number(value)}%`;
  if (format !== 'money' || !currency)
    return value.toLocaleString(LOCALE, { notation: 'compact' });
  return minorToMajor(value, currency).toLocaleString(LOCALE, {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: Math.min(1, currencyMinorDigits(currency)),
  });
}

export function formatBucket(key: string, bucket: ReportBucket, long = false): string {
  if (bucket === 'month')
    return date(key, { month: 'short', year: long ? 'numeric' : '2-digit' });
  const day = date(key, { day: 'numeric', month: 'short' });
  return long && bucket === 'week' ? `Week of ${day}` : day;
}

export type MetricChange = {
  direction: 'up' | 'down' | 'same';
  /** Good or bad for the organization, or neither. */
  tone: 'good' | 'bad' | 'neutral';
  text: string;
};

/**
 * How a figure moved since the period before: relative for amounts, in points for
 * rates, because "10% more" of a percentage reads two ways. Null when there is
 * nothing to compare.
 */
export function metricChange({
  value,
  previous,
  format,
  better,
}: ReportMetricVM): MetricChange | null {
  if (value === null || previous === null || previous === undefined) return null;
  const difference = value - previous;
  const size =
    format === 'percent'
      ? `${number(Math.abs(difference), 1)} points`
      : format === 'rating'
        ? Math.abs(difference).toFixed(1)
        : previous === 0
          ? null
          : `${number(Math.abs(difference / previous) * 100)}%`;
  // Too small to show counts as no change, rather than "up 0%".
  const same = difference === 0 || (size !== null && /^0(\.0)?(%| |$)/.test(size));
  if (same) return { direction: 'same', tone: 'neutral', text: 'No change' };
  const direction = difference > 0 ? 'up' : 'down';
  return {
    direction,
    tone: better ? (better === direction ? 'good' : 'bad') : 'neutral',
    text: size ?? 'None in the period before',
  };
}
