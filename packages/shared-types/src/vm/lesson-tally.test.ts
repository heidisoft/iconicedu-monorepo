import { describe, expect, it } from 'vitest';
import {
  LESSON_TALLY_BUCKETS,
  addLessonTallyCounts,
  emptyLessonTallyCounts,
  lessonTallyLines,
  lessonTallyMonth,
  sumLessonTallyGroup,
} from './lesson-tally';

describe('lesson tally helpers', () => {
  it('labels every count', () => {
    const counts = emptyLessonTallyCounts();
    const addresses = Object.entries(counts).flatMap(([group, values]) =>
      Object.keys(values).map((key) => `${group}.${key}`),
    );
    expect([...LESSON_TALLY_BUCKETS].sort()).toEqual(addresses.sort());
  });

  it('adds counts and sums a group', () => {
    const one = emptyLessonTallyCounts();
    one.cancelled.tutor = 2;
    one.cancelled.familyOnTime = 1;
    const total = addLessonTallyCounts(emptyLessonTallyCounts(), one);
    addLessonTallyCounts(total, one);
    expect(total.cancelled.tutor).toBe(4);
    expect(sumLessonTallyGroup(total, 'cancelled')).toBe(6);
  });

  it('lists only the non-zero counts of a group, in order', () => {
    const counts = emptyLessonTallyCounts();
    counts.planned.extraByFamily = 2;
    counts.planned.regular = 4;
    expect(lessonTallyLines(counts, 'planned')).toEqual([
      { bucket: 'planned.regular', label: 'Weekly lessons', value: 4 },
      { bucket: 'planned.extraByFamily', label: 'Extra, booked by the family', value: 2 },
    ]);
  });

  it('gives the calendar month as a period, across a year end', () => {
    expect(lessonTallyMonth('2026-12-24')).toEqual({
      from: '2026-12-01',
      to: '2027-01-01',
    });
    expect(lessonTallyMonth('2027-02-03')).toEqual({
      from: '2027-02-01',
      to: '2027-03-01',
    });
  });
});
