import { describe, expect, it } from 'vitest';
import { formatLessonDay, formatLessonTime, groupByDay } from './lesson-format';

describe('lesson format', () => {
  const now = new Date(2027, 0, 10, 9);

  it('names today and tomorrow', () => {
    expect(formatLessonDay(new Date(2027, 0, 10, 15).toISOString(), now)).toBe('Today');
    expect(formatLessonDay(new Date(2027, 0, 11, 15).toISOString(), now)).toBe(
      'Tomorrow',
    );
    expect(formatLessonDay(new Date(2027, 0, 14, 15).toISOString(), now)).not.toMatch(
      /Today|Tomorrow/,
    );
  });

  it('groups lessons by local day, in order', () => {
    const at = (day: number, hour: number) => ({
      startAt: new Date(2027, 0, day, hour).toISOString(),
    });
    const groups = groupByDay([at(12, 15), at(11, 16), at(11, 9)], now);
    expect(groups.map((group) => [group.label, group.items.length])).toEqual([
      ['Tomorrow', 2],
      [formatLessonDay(at(12, 15).startAt, now), 1],
    ]);
    expect(groups[0]!.items[0]).toEqual(at(11, 9));
  });
});

describe('lesson format in the viewer’s timezone', () => {
  // 17:00 UTC is 9:00 in Los Angeles and 12:00 in New York.
  const lesson = '2026-12-17T17:00:00.000Z';
  // 10:00 UTC on the 16th: still the 16th in both Los Angeles and Tokyo.
  const now = new Date('2026-12-16T10:00:00.000Z');

  it('times a lesson where the viewer is, not where the browser is', () => {
    expect(formatLessonTime(lesson, 'America/Los_Angeles')).toMatch(/^9:00/);
    expect(formatLessonTime(lesson, 'America/New_York')).toMatch(/^12:00/);
  });

  it('names the day in that timezone', () => {
    // Late on the 16th in Los Angeles is already the 17th in Tokyo.
    const evening = '2026-12-17T04:00:00.000Z';
    expect(formatLessonDay(evening, now, 'America/Los_Angeles')).toBe('Today');
    expect(formatLessonDay(evening, now, 'Asia/Tokyo')).toBe('Tomorrow');
    expect(
      groupByDay(
        [{ startAt: evening }, { startAt: lesson }],
        now,
        'America/Los_Angeles',
      ).map((group) => group.label),
    ).toEqual(['Today', 'Tomorrow']);
  });

  it('falls back to the browser for an unknown timezone', () => {
    expect(formatLessonTime(lesson, 'Not/AZone')).toBe(formatLessonTime(lesson));
  });
});
