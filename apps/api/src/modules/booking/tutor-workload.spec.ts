import {
  fitsWeeklyCommitment,
  teachingMinutesByWeek,
  tutorWeekOf,
} from './tutor-workload';

const hour = (startAt: string) => ({
  startAt,
  endAt: new Date(Date.parse(startAt) + 60 * 60_000).toISOString(),
});

describe('tutor weekly commitment', () => {
  it('groups by the tutor-local Monday week', () => {
    // Sunday 23:30 UTC is already Monday in Colombo.
    expect(tutorWeekOf('2027-02-07T23:30:00.000Z', 'UTC')).toBe('2027-02-01');
    expect(tutorWeekOf('2027-02-07T23:30:00.000Z', 'Asia/Colombo')).toBe('2027-02-08');
  });

  it('counts a lesson seen as both a claim and a schedule once', () => {
    const lesson = hour('2027-02-02T10:00:00.000Z');
    expect(teachingMinutesByWeek([lesson, lesson], 'UTC').get('2027-02-01')).toBe(60);
  });

  it('allows lessons up to the commitment and rejects any week over it', () => {
    const teaching = [hour('2027-02-01T10:00:00.000Z'), hour('2027-02-02T10:00:00.000Z')];
    const nextLessons = [
      hour('2027-02-03T10:00:00.000Z'),
      hour('2027-02-10T10:00:00.000Z'),
    ];
    expect(
      fitsWeeklyCommitment({
        lessons: nextLessons,
        tutorTimezone: 'UTC',
        weeklyCommitmentHours: 3,
        teaching,
      }),
    ).toBe(true);
    expect(
      fitsWeeklyCommitment({
        lessons: nextLessons,
        tutorTimezone: 'UTC',
        weeklyCommitmentHours: 2,
        teaching,
      }),
    ).toBe(false);
  });

  it('does not cap a tutor who has not set a commitment', () => {
    const lessons = [hour('2027-02-03T10:00:00.000Z')];
    const teaching = Array.from({ length: 40 }, (_, index) =>
      hour(
        new Date(
          Date.parse('2027-02-01T00:00:00.000Z') + index * 3_600_000,
        ).toISOString(),
      ),
    );
    for (const weeklyCommitmentHours of [0, null]) {
      expect(
        fitsWeeklyCommitment({
          lessons,
          tutorTimezone: 'UTC',
          weeklyCommitmentHours,
          teaching,
        }),
      ).toBe(true);
    }
  });
});
