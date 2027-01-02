import type { OrgPermissionKey } from '../payloads/org-access';
import type { OrgAddOnKey } from './org-add-ons';

/** The admin reports, in menu order. `overview` draws on the others. */
export const REPORT_IDS = [
  'overview',
  'sessions',
  'people',
  'enrollments',
  'tutors',
  'learning',
  'finance',
  'staff',
] as const;

export type ReportId = (typeof REPORT_IDS)[number];

/** The permission each report needs. `reports.export` is asked for on top, for a CSV. */
export const REPORT_PERMISSIONS: Record<ReportId, OrgPermissionKey> = {
  overview: 'reports.view',
  sessions: 'reports.sessions',
  people: 'reports.people',
  enrollments: 'reports.enrollments',
  tutors: 'reports.tutors',
  learning: 'reports.learning',
  finance: 'reports.finance',
  // Names staff and families, which `reports.view` promises not to (ADR-029).
  staff: 'reports.people',
};

/**
 * The reports that belong to an add-on (ADR-040 §8): they exist only while it is on.
 * Learning is assessment results; Dedicated staff is leads and what they look after.
 */
export const REPORT_ADD_ONS: Partial<Record<ReportId, OrgAddOnKey>> = {
  learning: 'assessments',
  staff: 'dedicated_staff',
};

export function isReportId(value: unknown): value is ReportId {
  return (REPORT_IDS as readonly unknown[]).includes(value);
}

/** Longest range one report covers, in days (both ends included). */
export const REPORT_MAX_DAYS = 366;

/**
 * How to write a value. `money` is in minor units of the report's `currency`,
 * `percent` runs 0-100, and `date` is YYYY-MM-DD.
 */
export type ReportFormat =
  | 'count'
  | 'hours'
  | 'percent'
  | 'rating'
  | 'money'
  | 'date'
  | 'text';

export interface ReportMetricVM {
  key: string;
  label: string;
  format: ReportFormat;
  /** Null when there is nothing to measure, which is not the same as zero. */
  value: number | null;
  /** The same figure for the period before; null or absent when it can't be compared. */
  previous?: number | null;
  /** Which way is better, for wording a change. Absent when neither is. */
  better?: 'up' | 'down';
  /** What the figure counts, in a few words. */
  hint: string;
}

export interface ReportSeriesVM {
  key: string;
  label: string;
}

export interface ReportPointVM {
  /** A date (YYYY-MM-DD, the start of the bucket) for a trend, or a category id. */
  key: string;
  /** The category's name; trends label themselves from `key`. */
  label: string;
  values: Record<string, number | null>;
}

interface ReportChartBase {
  id: string;
  title: string;
  description: string;
  format: ReportFormat;
}

export type ReportChartVM =
  | (ReportChartBase & {
      /** Over time: `stacked` when the series add up to a whole, else side by side or lines. */
      kind: 'stacked' | 'columns' | 'line';
      series: ReportSeriesVM[];
      points: ReportPointVM[];
    })
  | (ReportChartBase & {
      /** One measure across categories, largest first unless the order means something. */
      kind: 'bars';
      series: ReportSeriesVM[];
      points: ReportPointVM[];
    })
  | (ReportChartBase & {
      /** Sessions by weekday (0 = Monday) and hour of day. */
      kind: 'heatmap';
      cells: Array<{ day: number; hour: number; value: number }>;
    });

export interface ReportColumnVM {
  key: string;
  label: string;
  format: ReportFormat;
}

export type ReportCell = string | number | null;

export interface ReportTableVM {
  id: string;
  title: string;
  description?: string;
  columns: ReportColumnVM[];
  rows: ReportCell[][];
}

export type ReportBucket = 'day' | 'week' | 'month';

export interface ReportVM {
  report: ReportId;
  /** First and last day covered, both included, in `timezone`. */
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  timezone: string;
  bucket: ReportBucket;
  /** The currency every `money` value is in; null on reports without money. */
  currency: string | null;
  /** Currencies the organization has billed in. Amounts are never added across them. */
  currencies: string[];
  metrics: ReportMetricVM[];
  charts: ReportChartVM[];
  tables: ReportTableVM[];
}

/** Ready-made ranges, worked out in the organization's time zone. */
export const REPORT_PRESETS = [
  '7d',
  '30d',
  '90d',
  '12m',
  'this_month',
  'last_month',
] as const;

export type ReportPreset = (typeof REPORT_PRESETS)[number];

export interface ReportQuery {
  /** Used instead of `from` and `to`. With none of them, the last 30 days. */
  range?: ReportPreset;
  from?: string;
  to?: string;
  currency?: string;
}
