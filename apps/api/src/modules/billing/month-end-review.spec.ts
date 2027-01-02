import { reviewFlags, reviewWindowEnded, type ReviewFacts } from './month-end-review';

const clean: ReviewFacts = {
  kind: 'lessons_bill',
  subtotalMinor: 18000,
  adjustmentLines: 0,
  pastLessonLines: 0,
  lessonsOnHold: 0,
  lessonsWaiting: 0,
  previousSubtotalMinor: 18000,
};

describe('month-end review flags', () => {
  it('leaves an ordinary bill unflagged', () => {
    expect(reviewFlags(clean)).toEqual([]);
  });

  it.each([
    [{ lessonsOnHold: 1 }, ['lessons_on_hold']],
    [{ lessonsWaiting: 2 }, ['lessons_waiting']],
    [{ adjustmentLines: 1 }, ['adjustments']],
    [{ pastLessonLines: 1 }, ['past_lessons']],
    [{ kind: 'credit_note', adjustmentLines: 1 }, ['credit_note']],
    [{ previousSubtotalMinor: null }, ['first_bill']],
    [{ subtotalMinor: 27001 }, ['large_change']],
    [{ subtotalMinor: 27000 }, []],
  ])('flags %o as %o', (overrides, flags) => {
    expect(reviewFlags({ ...clean, ...overrides })).toEqual(flags);
  });

  it('ends the window after the review days', () => {
    expect(reviewWindowEnded('2027-02-04', '2027-02-06')).toBe(false);
    expect(reviewWindowEnded('2027-02-04', '2027-02-07')).toBe(true);
  });
});
