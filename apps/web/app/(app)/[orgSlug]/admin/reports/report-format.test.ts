import { describe, expect, it } from 'vitest';
import type { ReportFormat, ReportMetricVM } from '@iconicedu/shared-types';

import { formatAxis, formatBucket, formatValue, metricChange } from './report-format';
import { readReportQuery, reportGroups, reportQueryString } from './report-sections';

describe('formatValue', () => {
  it('writes each kind of value, and a dash for nothing measured', () => {
    expect(formatValue(123456, 'money', 'USD')).toBe('$1,234.56');
    expect(formatValue(1234, 'money', 'JPY')).toBe('¥1,234');
    expect(formatValue(66.666, 'percent', null)).toBe('66.7%');
    expect(formatValue(1.5, 'hours', null)).toBe('1.5 h');
    expect(formatValue(4, 'rating', null)).toBe('4.0');
    expect(formatValue('2026-12-09', 'date', null)).toBe('Dec 9, 2026');
    expect(formatValue(null, 'percent', null)).toBe('–');
    expect(formatValue(0, 'count', null)).toBe('0');
  });

  it('keeps axis and bucket labels short', () => {
    expect(formatAxis(1_250_000, 'money', 'USD')).toBe('$12.5K');
    expect(formatBucket('2026-12-07', 'week')).toBe('Dec 7');
    expect(formatBucket('2026-12-07', 'week', true)).toBe('Week of Dec 7');
    expect(formatBucket('2026-12-01', 'month', true)).toBe('Dec 2026');
  });
});

describe('metricChange', () => {
  const metric = (
    value: number | null,
    previous: number | null | undefined,
    format: ReportFormat = 'count',
    better?: 'up' | 'down',
  ) =>
    metricChange({
      key: 'k',
      label: '',
      hint: '',
      value,
      previous,
      format,
      better,
    } as ReportMetricVM);

  it('judges a rise by whether more is better', () => {
    expect(metric(15, 10, 'count', 'up')).toEqual({
      direction: 'up',
      tone: 'good',
      text: '50%',
    });
    expect(metric(15, 10, 'count', 'down')?.tone).toBe('bad');
    expect(metric(15, 10)?.tone).toBe('neutral');
  });

  it('compares rates in points and ratings in stars', () => {
    expect(metric(60, 50, 'percent', 'up')?.text).toBe('10 points');
    expect(metric(4.2, 4.7, 'rating', 'up')).toMatchObject({ text: '0.5', tone: 'bad' });
  });

  it('never divides by zero or invents a comparison', () => {
    expect(metric(3, 0, 'count', 'up')?.text).toBe('None in the period before');
    expect(metric(0, 0)?.text).toBe('No change');
    expect(metric(1000, 1001)?.text).toBe('No change');
    expect(metric(3, null)).toBeNull();
    expect(metric(3, undefined)).toBeNull();
    expect(metric(null, 3)).toBeNull();
  });
});

describe('report URLs', () => {
  it('reads a preset, dates or nothing', () => {
    expect(readReportQuery({})).toEqual({ range: '30d' });
    expect(readReportQuery({ range: '90d', from: '2026-01-01' })).toEqual({
      range: '90d',
    });
    expect(readReportQuery({ range: 'forever' })).toEqual({ range: '30d' });
    expect(
      readReportQuery({ from: '2026-01-01', to: '2026-02-01', currency: 'CAD' }),
    ).toEqual({ from: '2026-01-01', to: '2026-02-01', currency: 'CAD' });
  });

  it('leaves out what is not chosen', () => {
    expect(reportQueryString({ range: '7d', currency: undefined })).toBe('range=7d');
  });
});

describe('reportGroups', () => {
  const ids = (held: string[], assessments = true, dedicatedStaff = true) =>
    reportGroups((permission) => held.includes(permission), {
      assessments,
      dedicatedStaff,
    }).flatMap(({ reports }) => reports.map(({ id }) => id));

  it('lists only the reports someone may open', () => {
    expect(ids(['reports.view', 'reports.finance'])).toEqual(['overview', 'finance']);
    expect(ids(['reports.view', 'reports.learning'])).toEqual(['overview', 'learning']);
    // The learning report has nothing to say while assessments are off.
    expect(ids(['reports.view', 'reports.learning'], false)).toEqual(['overview']);
  });

  it('shows the dedicated staff report with the people report, while its flag is on', () => {
    expect(ids(['reports.view', 'reports.people'])).toEqual([
      'overview',
      'people',
      'staff',
    ]);
    expect(ids(['reports.view', 'reports.people'], true, false)).toEqual([
      'overview',
      'people',
    ]);
  });
});
