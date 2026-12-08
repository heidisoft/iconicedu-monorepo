import {
  earliestFirstLessonAt,
  meetsNewClassNotice,
  newClassNoticeDaysOf,
} from './booking-notice';

describe('new-class notice', () => {
  it('lets an offering override the organization notice', () => {
    const settings = { newClassNoticeDays: 7 };
    expect(
      newClassNoticeDaysOf({ settings, offering: { newClassNoticeDays: null } }),
    ).toBe(7);
    expect(newClassNoticeDaysOf({ settings, offering: { newClassNoticeDays: 2 } })).toBe(
      2,
    );
    expect(newClassNoticeDaysOf({ settings, offering: { newClassNoticeDays: 0 } })).toBe(
      0,
    );
  });

  it('counts calendar days in the tutor timezone, not hours from now', () => {
    // Monday 1 Feb 2027, 23:30 in Colombo (UTC+5:30) is still 18:00 UTC.
    const now = new Date('2027-02-01T18:00:00.000Z');
    // Seven days later is Monday 8 Feb, from midnight Colombo time.
    expect(earliestFirstLessonAt(now, 7, 'Asia/Colombo').toISOString()).toBe(
      '2027-02-07T18:30:00.000Z',
    );
    // In UTC it is still Monday 1 Feb, so Monday 8 Feb starts at 00:00 UTC.
    expect(earliestFirstLessonAt(now, 7, 'UTC').toISOString()).toBe(
      '2027-02-08T00:00:00.000Z',
    );
  });

  it('accepts a first lesson exactly at the boundary and rejects one just before it', () => {
    const now = new Date('2027-02-01T09:00:00.000Z');
    expect(meetsNewClassNotice('2027-02-08T00:00:00.000Z', now, 7, 'UTC')).toBe(true);
    expect(meetsNewClassNotice('2027-02-07T23:59:00.000Z', now, 7, 'UTC')).toBe(false);
  });

  it('keeps the tutor-local midnight across a daylight saving change', () => {
    // US clocks spring forward on Sunday 14 March 2027.
    const now = new Date('2027-03-10T15:00:00.000Z');
    expect(earliestFirstLessonAt(now, 7, 'America/New_York').toISOString()).toBe(
      '2027-03-17T04:00:00.000Z',
    );
  });

  it('never allows a time already past, even with no notice', () => {
    const now = new Date('2027-02-01T09:00:00.000Z');
    expect(earliestFirstLessonAt(now, 0, 'UTC').toISOString()).toBe(now.toISOString());
    expect(meetsNewClassNotice('2027-02-01T08:59:00.000Z', now, 0, 'UTC')).toBe(false);
    expect(meetsNewClassNotice('not a date', now, 0, 'UTC')).toBe(false);
  });
});
