import { describe, expect, it } from 'vitest';
import { describeGrades, gradesBetween } from './grade-ranges';
import { priceTableRanges, type PriceTableRowVM } from './price-table';

const row = (gradeId: string | null, amountMinor: number): PriceTableRowVM => ({
  gradeId,
  tutorPay: { current: { amountMinor, effectiveFrom: '2026-12-01' }, upcoming: null },
  tutorHourly: { amountMinor, source: 'tutor' },
});

describe('price table ranges (ADR-043 §1)', () => {
  it('joins neighbouring grades with the same prices, in grade order', () => {
    const ranges = priceTableRanges([
      row('grade_10', 900),
      row('grade_7', 1000),
      row('grade_6', 1000),
      row(null, 800),
      row('grade_9', 1000),
    ]);
    expect(ranges.map((range) => range.gradeIds)).toEqual([
      null,
      ['grade_6', 'grade_7'],
      // Grade 8 has no price of its own, so 9 isn't next to 7.
      ['grade_9'],
      ['grade_10'],
    ]);
  });

  it('keeps apart grades that are about to change differently', () => {
    const changing = row('grade_7', 1000);
    changing.tutorPay.upcoming = { amountMinor: 1100, effectiveFrom: '2027-01-01' };
    expect(priceTableRanges([row('grade_6', 1000), changing])).toHaveLength(2);
  });

  it('names a range the way people do', () => {
    expect(describeGrades(null)).toBe('All grades');
    expect(describeGrades(['grade_6'])).toBe('Grade 6');
    expect(describeGrades(gradesBetween('grade_8', 'grade_6'))).toBe(
      'Middle school (Grade 6 to Grade 8)',
    );
    expect(describeGrades(['grade_3', 'grade_4'], 'gb')).toBe('Year 3 to Year 4');
    expect(describeGrades(['grade_3', 'grade_5'])).toBe('Grade 3, Grade 5');
  });
});
