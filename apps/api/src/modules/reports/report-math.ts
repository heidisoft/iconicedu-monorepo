import type { ReportPointVM } from '@iconicedu/shared-types';
import { bucketKeys, bucketOf, type ReportRange } from './report-range';

/** Small sums shared by the reports. */

export const sum = (values: number[]) =>
  values.reduce((total, value) => total + value, 0);

export const average = (values: number[]): number | null =>
  values.length ? sum(values) / values.length : null;

/** Part of a whole as 0-100; null when there is no whole. */
export const percent = (part: number, whole: number): number | null =>
  whole > 0 ? (part / whole) * 100 : null;

export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

/** Adds amounts into each bucket of the range, per series. Items outside it are ignored. */
export function trend(
  range: ReportRange,
  series: string[],
  items: Array<{ date: string; series: string; amount: number }>,
): ReportPointVM[] {
  const points = new Map<string, ReportPointVM>(
    bucketKeys(range).map((key) => [
      key,
      { key, label: key, values: Object.fromEntries(series.map((name) => [name, 0])) },
    ]),
  );
  for (const item of items) {
    if (item.date < range.from || item.date > range.to) continue;
    const point = points.get(bucketOf(item.date, range.bucket));
    if (point) point.values[item.series] = (point.values[item.series] ?? 0) + item.amount;
  }
  return [...points.values()];
}

/** How many different ids appear in each bucket. */
export function distinctTrend(
  range: ReportRange,
  series: string,
  items: Array<{ date: string; ids: string[] }>,
): ReportPointVM[] {
  const seen = new Map(bucketKeys(range).map((key) => [key, new Set<string>()]));
  for (const { date, ids } of items) {
    if (date < range.from || date > range.to) continue;
    const bucket = seen.get(bucketOf(date, range.bucket));
    ids.forEach((id) => bucket?.add(id));
  }
  return [...seen].map(([key, ids]) => ({
    key,
    label: key,
    values: { [series]: ids.size },
  }));
}

/** One bar per category, largest first. Past `limit`, the rest fold into "Other". */
export function topBars(
  series: string,
  entries: Array<{ key: string; label: string; value: number }>,
  limit = 8,
): ReportPointVM[] {
  const sorted = entries
    .filter(({ value }) => value !== 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const shown = sorted.length > limit ? sorted.slice(0, limit - 1) : sorted;
  const rest = sorted.slice(shown.length);
  return [
    ...shown,
    ...(rest.length
      ? [
          {
            key: 'other',
            label: `Other (${rest.length})`,
            value: sum(rest.map(({ value }) => value)),
          },
        ]
      : []),
  ].map(({ key, label, value }) => ({ key, label, values: { [series]: value } }));
}

/** Bars in a fixed order, keeping zeros, for scales and stages. */
export function orderedBars(
  series: string,
  entries: Array<{ key: string; label: string; value: number }>,
): ReportPointVM[] {
  return entries.map(({ key, label, value }) => ({
    key,
    label,
    values: { [series]: value },
  }));
}

/** The middle value, or the mean of the two middle ones; null for none. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
