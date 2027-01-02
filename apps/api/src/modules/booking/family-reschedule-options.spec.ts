import { EMPTY_DAY_AVAILABILITY } from '@iconicedu/shared-types';
import {
  EXTRA_LESSON_WINDOW_DAYS,
  extraLessonCandidates,
  familyRescheduleCandidates,
  isWithinWeeklyHours,
} from './family-reschedule-options';

const input = {
  original: {
    startAt: new Date('2027-03-14T15:00:00Z'),
    endAt: new Date('2027-03-14T16:30:00Z'),
  },
  now: new Date('2027-03-03T20:00:00Z'),
  noticeHours: 7 * 24,
  timezone: 'America/New_York',
  availability: { ...EMPTY_DAY_AVAILABILITY, Sun: [9, 10, 11, 15] },
};

it('preserves duration, requires consecutive hours, and honors the notice', () => {
  const options = familyRescheduleCandidates(input);
  expect(options).toContainEqual({
    startAt: '2027-03-14T13:00:00.000Z',
    endAt: '2027-03-14T14:30:00.000Z',
  });
  expect(options.every(({ startAt }) => startAt >= '2027-03-10')).toBe(true);
  expect(options.every(({ startAt }) => !startAt.includes('T19:00'))).toBe(true);
  expect(options.every(({ startAt }) => startAt <= '2027-03-28T15:00:00.000Z')).toBe(
    true,
  );
  expect(
    options.some(
      ({ startAt }) => Date.parse(startAt) === input.original.startAt.getTime(),
    ),
  ).toBe(false);
});

it('counts notice in hours, so a lesson can move to later the same week', () => {
  const options = familyRescheduleCandidates({
    ...input,
    // Saturday 10:30 in New York, for a lesson on Sunday at 11:00.
    now: new Date('2027-03-13T15:30:00Z'),
    noticeHours: 24,
    availability: { ...input.availability, Sun: [], Tue: [9, 10] },
  });
  expect(options[0]?.startAt).toBe('2027-03-16T13:00:00.000Z');
  expect(
    familyRescheduleCandidates({
      ...input,
      now: new Date('2027-03-13T15:30:00Z'),
      noticeHours: 24,
      availability: { ...input.availability, Sun: [9, 10, 12, 13] },
    })[0]?.startAt,
  ).toBe('2027-03-14T16:00:00.000Z');
});

it('does not offer replacements once the original lesson has started', () => {
  expect(familyRescheduleCandidates({ ...input, now: input.original.startAt })).toEqual(
    [],
  );
});

it.each([
  // Mondays 22:00 to midnight and Tuesdays until 1:00, in New York.
  ['half past, inside', '2027-03-16T02:30:00Z', '2027-03-16T03:30:00Z', true],
  [
    'across midnight into open hours',
    '2027-03-16T03:30:00Z',
    '2027-03-16T04:30:00Z',
    true,
  ],
  ['ending as the hours end', '2027-03-16T04:00:00Z', '2027-03-16T05:00:00Z', true],
  ['running past the end', '2027-03-16T04:15:00Z', '2027-03-16T05:15:00Z', false],
  ['starting before they open', '2027-03-16T01:45:00Z', '2027-03-16T02:45:00Z', false],
])('judges weekly hours by each hour touched: %s', (_name, startAt, endAt, inside) => {
  expect(
    isWithinWeeklyHours(
      { startAt: new Date(startAt), endAt: new Date(endAt) },
      'America/New_York',
      { ...EMPTY_DAY_AVAILABILITY, Mon: [22, 23], Tue: [0] },
    ),
  ).toBe(inside);
});

describe('extraLessonCandidates (ADR-025)', () => {
  const extra = {
    durationMinutes: 60,
    // Wednesday 3 March, 15:00 in New York.
    now: new Date('2027-03-03T20:00:00Z'),
    noticeHours: 24,
    timezone: 'America/New_York',
    availability: { ...EMPTY_DAY_AVAILABILITY, Thu: [16], Sun: [9, 10] },
  };

  it('offers the tutor’s open hours from the notice to four weeks out', () => {
    const options = extraLessonCandidates(extra);
    // Thursday 4 March at 16:00 is 25 hours ahead: past the 24-hour notice.
    expect(options[0]).toEqual({
      startAt: '2027-03-04T21:00:00.000Z',
      endAt: '2027-03-04T22:00:00.000Z',
    });
    const last = Date.parse(options.at(-1)!.startAt);
    expect(last).toBeLessThanOrEqual(
      extra.now.getTime() + EXTRA_LESSON_WINDOW_DAYS * 24 * 3_600_000,
    );
    // Four Thursdays and four Sundays with two hours each.
    expect(options).toHaveLength(12);
  });

  it('honours the notice and stops before the class ends', () => {
    expect(extraLessonCandidates({ ...extra, noticeHours: 48 })[0]?.startAt).toBe(
      '2027-03-07T14:00:00.000Z',
    );
    expect(
      extraLessonCandidates({ ...extra, endsAt: new Date('2027-03-08T05:00:00Z') }),
    ).toHaveLength(3);
  });

  it('needs room for the whole lesson in the tutor’s hours, across daylight saving', () => {
    expect(
      extraLessonCandidates({ ...extra, durationMinutes: 90 }).map((option) =>
        option.startAt.slice(11, 16),
      ),
      // Sundays at 9:00 in New York: EST on 7 March, EDT from 14 March.
    ).toEqual(['14:00', '13:00', '13:00', '13:00']);
  });
});
