import { EMPTY_DAY_AVAILABILITY } from '@iconicedu/shared-types';
import { findWeeklySlotCandidates } from './weekly-slot-candidates';

const input = {
  orgId: 'org-a',
  tutorProfileId: 'tutor-a',
  tutorTimezone: 'America/New_York',
  availability: { ...EMPTY_DAY_AVAILABILITY, Sun: [9, 10, 10, 12, -1, 24] },
  searchStart: new Date('2027-03-07T00:00:00Z'),
  searchEnd: new Date('2027-03-08T00:00:00Z'),
  horizonEnd: new Date('2027-03-28T23:59:00Z'),
  durationMinutes: 90,
  occupiedSchedules: [],
  holdsAndBlocks: [],
  closures: [],
};

describe('findWeeklySlotCandidates', () => {
  it('requires consecutive available hours and preserves local starts across DST', () => {
    const results = findWeeklySlotCandidates(input);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ weekday: 'SU', tutorLocalTime: '09:00' });
    expect(results[0]?.coverage.lessons.slice(0, 2)).toEqual([
      { startAt: '2027-03-07T14:00:00.000Z', endAt: '2027-03-07T15:30:00.000Z' },
      { startAt: '2027-03-14T13:00:00.000Z', endAt: '2027-03-14T14:30:00.000Z' },
    ]);
  });

  it('uses the tutor recurrence as the legacy default when no family timezone is supplied', () => {
    expect(findWeeklySlotCandidates(input)[0]).toMatchObject({
      recurrenceWeekday: 'SU',
      recurrenceLocalTime: '09:00',
      recurrenceTimezone: 'America/New_York',
    });
  });

  it('excludes conflicting slots before returning candidates', () => {
    expect(
      findWeeklySlotCandidates({
        ...input,
        holdsAndBlocks: [
          { startAt: '2027-03-21T13:30:00.000Z', endAt: '2027-03-21T14:30:00.000Z' },
        ],
      }),
    ).toEqual([]);
  });

  it('does not offer a spring-forward hour that cannot round-trip', () => {
    expect(
      findWeeklySlotCandidates({
        ...input,
        availability: { ...EMPTY_DAY_AVAILABILITY, Sun: [2] },
        searchStart: new Date('2027-03-14T00:00:00Z'),
        searchEnd: new Date('2027-03-15T00:00:00Z'),
        durationMinutes: 60,
      }),
    ).toEqual([]);
  });

  it('does not move the first lesson out of the requested window after a closure', () => {
    expect(
      findWeeklySlotCandidates({
        ...input,
        closures: [{ startAt: '2027-03-07T00:00:00Z', endAt: '2027-03-08T00:00:00Z' }],
      }),
    ).toEqual([]);
  });

  it('keeps the family wall-clock time through different DST transition dates', () => {
    const familyOwned = {
      ...input,
      tutorTimezone: 'Europe/London',
      recurrenceTimezone: 'America/New_York',
      availability: { ...EMPTY_DAY_AVAILABILITY, Sun: [13, 14] },
      searchStart: new Date('2027-03-07T00:00:00Z'),
      searchEnd: new Date('2027-03-08T00:00:00Z'),
      horizonEnd: new Date('2027-03-29T23:59:00Z'),
      durationMinutes: 60,
    };

    const results = findWeeklySlotCandidates(familyOwned);

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      recurrenceWeekday: 'SU',
      recurrenceLocalTime: '09:00',
      recurrenceTimezone: 'America/New_York',
    });
    expect(results[0]?.coverage.lessons.map((lesson) => lesson.startAt)).toEqual([
      '2027-03-07T14:00:00.000Z',
      '2027-03-14T13:00:00.000Z',
      '2027-03-21T13:00:00.000Z',
      '2027-03-28T13:00:00.000Z',
    ]);
  });

  it('does not offer a family-owned recurrence the tutor cannot cover after DST', () => {
    expect(
      findWeeklySlotCandidates({
        ...input,
        tutorTimezone: 'Europe/London',
        recurrenceTimezone: 'America/New_York',
        availability: { ...EMPTY_DAY_AVAILABILITY, Sun: [14] },
        searchStart: new Date('2027-03-07T00:00:00Z'),
        searchEnd: new Date('2027-03-08T00:00:00Z'),
        horizonEnd: new Date('2027-03-21T23:59:00Z'),
        durationMinutes: 60,
      }),
    ).toEqual([]);
  });
});
