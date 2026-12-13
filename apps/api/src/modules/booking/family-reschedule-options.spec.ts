import { EMPTY_DAY_AVAILABILITY } from '@iconicedu/shared-types';
import { familyRescheduleCandidates } from './family-reschedule-options';

const input = {
  original: {
    startAt: new Date('2027-03-14T15:00:00Z'),
    endAt: new Date('2027-03-14T16:30:00Z'),
  },
  now: new Date('2027-03-03T20:00:00Z'),
  noticeDays: 7,
  timezone: 'America/New_York',
  availability: { ...EMPTY_DAY_AVAILABILITY, Sun: [9, 10, 11, 15] },
};

it('preserves duration, requires consecutive hours, and honors tutor-local notice', () => {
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

it('does not offer replacements once the original lesson has started', () => {
  expect(familyRescheduleCandidates({ ...input, now: input.original.startAt })).toEqual(
    [],
  );
});
