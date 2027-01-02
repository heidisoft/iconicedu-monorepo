import { describe, expect, it } from 'vitest';
import { dateOfWeekday, daysOfTimes, weeksOfTimes } from './day-times';

const at = (startAt: string) => ({ startAt });
const options = {
  from: '2027-01-04',
  today: '2027-01-04',
  timeZone: 'America/New_York',
  locale: 'en-US',
};

describe('daysOfTimes (ADR-042 §7)', () => {
  it('shows seven days from the first, days with nothing included', () => {
    const days = daysOfTimes([at('2027-01-06T15:00:00Z')], options);
    expect(days.map((day) => day.date)).toEqual([
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-09',
      '2027-01-10',
    ]);
    expect(days.slice(0, 3).map((day) => day.label)).toEqual([
      'Today',
      'Tomorrow',
      'Wed, Jan 6',
    ]);
    expect(days.map((day) => day.items.length)).toEqual([0, 0, 1, 0, 0, 0, 0]);
  });

  it('puts times on the viewer’s own day and part of the day, in order', () => {
    // 03:30Z is 10:30 PM the day before in New York.
    const days = daysOfTimes(
      [
        at('2027-01-06T03:30:00Z'),
        at('2027-01-05T23:00:00Z'),
        at('2027-01-05T18:00:00Z'),
        at('2027-01-05T14:00:00Z'),
      ],
      options,
    );
    expect(
      days[1]!.periods.map(({ label, items }) => [label, items.map((i) => i.startAt)]),
    ).toEqual([
      ['Morning', ['2027-01-05T14:00:00Z']],
      ['Afternoon', ['2027-01-05T18:00:00Z']],
      ['Evening', ['2027-01-05T23:00:00Z']],
      ['Late night', ['2027-01-06T03:30:00Z']],
    ]);
    expect(days[2]!.items).toEqual([]);
  });
});

describe('weeksOfTimes', () => {
  it('covers up to the last time and finds the first week with one', () => {
    const items = [at('2027-01-13T15:00:00Z'), at('2027-01-29T15:00:00Z')];
    expect(weeksOfTimes(items, options)).toEqual({ count: 4, first: 1 });
    expect(weeksOfTimes([], options)).toEqual({ count: 1, first: 0 });
  });
});

it('dates a weekly time within the seven days shown', () => {
  // 2027-01-06 is a Wednesday.
  expect(dateOfWeekday('2027-01-06', 'WE')).toBe('2027-01-06');
  expect(dateOfWeekday('2027-01-06', 'TU')).toBe('2027-01-12');
});
