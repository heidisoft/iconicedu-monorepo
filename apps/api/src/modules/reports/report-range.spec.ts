import { bucketKeys, bucketOf, reportInstants, resolveReportRange } from './report-range';

const TODAY = '2026-12-16';

describe('resolveReportRange', () => {
  it('covers the last 30 days by default, against the 30 before', () => {
    expect(resolveReportRange({}, TODAY)).toEqual({
      from: '2026-11-17',
      to: '2026-12-16',
      previousFrom: '2026-10-18',
      previousTo: '2026-11-16',
      bucket: 'day',
    });
  });

  it('ends an unfinished month today, so it is compared with as many days', () => {
    expect(resolveReportRange({ from: '2026-12-01', to: '2026-12-31' }, TODAY)).toEqual(
      expect.objectContaining({
        to: TODAY,
        previousFrom: '2026-11-15',
        previousTo: '2026-11-30',
      }),
    );
  });

  it('works out the ready-made ranges from the organization’s today', () => {
    const dates = (range: '7d' | 'this_month' | 'last_month', today = TODAY) => {
      const { from, to } = resolveReportRange({ range }, today);
      return [from, to];
    };
    expect(dates('7d')).toEqual(['2026-12-10', TODAY]);
    expect(dates('this_month')).toEqual(['2026-12-01', TODAY]);
    expect(dates('last_month')).toEqual(['2026-11-01', '2026-11-30']);
    expect(dates('last_month', '2027-01-05')).toEqual(['2026-12-01', '2026-12-31']);
  });

  it('uses wider buckets for longer ranges', () => {
    const bucket = (from: string) => resolveReportRange({ from }, TODAY).bucket;
    expect(bucket('2026-11-16')).toBe('day');
    expect(bucket('2026-11-15')).toBe('week');
    expect(bucket('2026-01-01')).toBe('month');
  });

  it.each([
    [{ from: '2026-12-10', to: '2026-12-01' }, 'must not be after'],
    [{ from: '2026-12-17' }, 'up to today'],
    [{ from: '2026-02-30' }, 'isn’t a real date'],
    [{ from: '2025-12-01' }, 'at most a year'],
  ])('refuses %j', (query, message) => {
    expect(() => resolveReportRange(query, TODAY)).toThrow(message);
  });
});

describe('reportInstants', () => {
  it('starts days at local midnight and never runs past now', () => {
    const range = resolveReportRange({ from: '2026-12-15', to: TODAY }, TODAY);
    const now = new Date('2026-12-16T15:00:00Z');
    expect(reportInstants(range, 'America/New_York', now)).toEqual({
      previousFrom: new Date('2026-12-13T05:00:00Z'),
      from: new Date('2026-12-15T05:00:00Z'),
      until: now,
    });
  });
});

describe('buckets', () => {
  it('starts weeks on Monday and lists every one, including the first part week', () => {
    expect(bucketOf('2026-12-13', 'week')).toBe('2026-12-07');
    expect(bucketOf('2026-12-14', 'week')).toBe('2026-12-14');
    const keys = bucketKeys(resolveReportRange({ from: '2026-11-11' }, TODAY));
    expect(keys[0]).toBe('2026-11-09');
    expect(keys).toHaveLength(6);
  });
});
