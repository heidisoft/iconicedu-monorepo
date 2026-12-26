import { introductoryGuarantee, introductoryLessonKeys } from './introductory-guarantee';

const at = (iso: string) => new Date(iso);
function lesson(key: string, start = key) {
  const startAt = at(start);
  return {
    occurrenceKey: at(key),
    startAt,
    endAt: new Date(startAt.getTime() + 60 * 60_000),
  };
}
const FIRST = '2027-01-05T17:00:00.000Z';
const SECOND = '2027-01-12T17:00:00.000Z';
const open = (now: string, lessons = [lesson(FIRST), lesson(SECOND)]) =>
  introductoryGuarantee({
    freeKeys: [Date.parse(FIRST)],
    lessons,
    now: at(now),
    timezone: 'UTC',
  });

describe('introductory guarantee', () => {
  it('opens when the free lesson ends and closes when the first paid lesson starts', () => {
    expect(open('2027-01-05T16:00:00.000Z')).toBeNull();
    expect(open('2027-01-05T17:30:00.000Z')).toBeNull();
    expect(open('2027-01-08T12:00:00.000Z')).toEqual({
      effectiveFrom: '2027-01-08',
      paidFrom: at(SECOND),
    });
    expect(open('2027-01-12T16:59:59.000Z')).not.toBeNull();
    expect(open(SECOND)).toBeNull();
  });

  it('ends the class tomorrow on the day of the lesson, so the tutor is still paid', () => {
    expect(open('2027-01-05T19:00:00.000Z')?.effectiveFrom).toBe('2027-01-06');
  });

  it('leaves a lesson it could not release to staff', () => {
    // The paid lesson of the 12th was moved to the 15th; ending the class on the
    // 13th would leave it booked.
    expect(
      open('2027-01-13T12:00:00.000Z', [
        lesson(FIRST),
        lesson(SECOND, '2027-01-15T17:00:00.000Z'),
      ]),
    ).toBeNull();
  });

  it('never applies without an introductory offer', () => {
    expect(
      introductoryLessonKeys([
        { startAt: FIRST, endAt: FIRST, billingDate: '2027-01-05', priceMinor: 4500 },
      ]),
    ).toEqual([]);
    expect(
      introductoryGuarantee({
        freeKeys: [],
        lessons: [lesson(FIRST)],
        now: at('2027-01-08T12:00:00.000Z'),
        timezone: 'UTC',
      }),
    ).toBeNull();
  });
});
