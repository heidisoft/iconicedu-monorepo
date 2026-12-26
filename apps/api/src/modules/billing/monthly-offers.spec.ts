import type { OfferRuleRow } from './automatic-offers';
import {
  monthlyLessonDates,
  monthlyProgress,
  monthlySavings,
  monthStartOf,
  nextMonthStart,
  type MonthlyCharge,
  type MonthlyClass,
} from './monthly-offers';

// January 2027 starts on a Friday: 4 Mondays, 4 Wednesdays, 5 Fridays.
const MONTH = '2027-01-01';
const SCOPE = { subjectId: 'maths', tutorProfileId: 'tutor-ann', classroomId: 'room-1' };

function monthly(overrides: Partial<OfferRuleRow> = {}): OfferRuleRow {
  return {
    id: 'monthly',
    offerType: 'monthly_lessons',
    scope: 'organization',
    subjectId: null,
    tutorProfileId: null,
    classroomId: null,
    enabled: true,
    minCount: 8,
    basisPoints: 500,
    label: 'Monthly lessons saving',
    effectiveFrom: '2026-12-01',
    ...overrides,
  };
}

function weekly(
  id: string,
  weekday: string,
  overrides: Partial<MonthlyClass> = {},
): MonthlyClass {
  return {
    enrollmentId: id,
    billingStartDate: '2026-11-01',
    withdrawnFrom: null,
    weekdays: [{ from: '2026-11-01', weekday }],
    ...overrides,
  };
}

function charge(overrides: Partial<MonthlyCharge> = {}): MonthlyCharge {
  return {
    learnerProfileId: 'kid-a',
    ...SCOPE,
    billingDate: '2027-01-04',
    paidMinor: 5_000,
    appliedOfferBasisPoints: 0,
    ...overrides,
  };
}

describe('month helpers', () => {
  it('finds the month start and the next month, across a year end', () => {
    expect(monthStartOf('2027-01-19')).toBe(MONTH);
    expect(nextMonthStart('2026-12-01')).toBe(MONTH);
  });
});

describe('monthlyLessonDates', () => {
  it('counts every weekly lesson date in the month, across classes', () => {
    const dates = monthlyLessonDates([weekly('e1', 'MO'), weekly('e2', 'FR')], [], MONTH);
    expect(dates).toHaveLength(9);
    expect(dates[0]).toEqual({ enrollmentId: 'e1', date: '2027-01-04' });
  });

  it('takes off unforgiven family cancellations but keeps tutor and forgiven ones', () => {
    const dates = monthlyLessonDates(
      [weekly('e1', 'MO')],
      [
        { enrollmentId: 'e1', date: '2027-01-04', stillCounts: false },
        { enrollmentId: 'e1', date: '2027-01-11', stillCounts: true },
        { enrollmentId: 'e2', date: '2027-01-18', stillCounts: false },
      ],
      MONTH,
    );
    expect(dates.map((row) => row.date)).toEqual([
      '2027-01-11',
      '2027-01-18',
      '2027-01-25',
    ]);
  });

  it('starts at the first billed lesson, stops at withdrawal and follows time changes', () => {
    expect(
      monthlyLessonDates(
        [
          weekly('e1', 'MO', {
            billingStartDate: '2027-01-10',
            withdrawnFrom: '2027-01-25',
          }),
        ],
        [],
        MONTH,
      ).map((row) => row.date),
    ).toEqual(['2027-01-11', '2027-01-18']);
    expect(
      monthlyLessonDates(
        [
          weekly('e1', 'MO', {
            weekdays: [
              { from: '2026-11-01', weekday: 'MO' },
              { from: '2027-01-15', weekday: 'WE' },
            ],
          }),
        ],
        [],
        MONTH,
      ).map((row) => row.date),
    ).toEqual(['2027-01-04', '2027-01-11', '2027-01-20', '2027-01-27']);
  });

  it('counts one-off extra lessons in the month, less a family cancellation of one', () => {
    const dates = monthlyLessonDates(
      [weekly('e1', 'MO', { extraDates: ['2027-01-07', '2027-01-14', '2027-02-02'] })],
      [{ enrollmentId: 'e1', date: '2027-01-14', stillCounts: false }],
      MONTH,
    );
    expect(dates).toHaveLength(5);
    expect(dates.at(-1)).toEqual({ enrollmentId: 'e1', date: '2027-01-07' });
  });

  it('can stop early for a count so far', () => {
    expect(
      monthlyLessonDates([weekly('e1', 'MO')], [], MONTH, '2027-01-12'),
    ).toHaveLength(2);
  });
});

describe('monthlySavings', () => {
  const charges = Array.from({ length: 8 }, () => charge());

  it('pays the rule’s share of what was paid once the child reached the count', () => {
    expect(
      monthlySavings({
        rows: [monthly()],
        combinations: [],
        charges,
        lessonsCounted: 8,
        month: MONTH,
      }),
    ).toEqual([
      {
        offerId: 'monthly',
        label: 'Monthly lessons saving',
        basisPoints: 500,
        savingMinor: 2_000,
      },
    ]);
    expect(
      monthlySavings({
        rows: [monthly()],
        combinations: [],
        charges,
        lessonsCounted: 7,
        month: MONTH,
      }),
    ).toEqual([]);
  });

  it('adds only what is above a lesson’s own offers under "largest only"', () => {
    const [saving] = monthlySavings({
      rows: [monthly()],
      combinations: [],
      charges: [
        charge({ appliedOfferBasisPoints: 300 }),
        charge({ appliedOfferBasisPoints: 1000 }),
      ],
      lessonsCounted: 8,
      month: MONTH,
    });
    // 2% of 5000 on the first lesson; nothing on the second.
    expect(saving?.savingMinor).toBe(100);
  });

  it('fills up to the cap under "add up"', () => {
    const [saving] = monthlySavings({
      rows: [monthly()],
      combinations: [
        { id: 'c', mode: 'add_up', capBasisPoints: 1200, effectiveFrom: '2026-01-01' },
      ],
      charges: [
        charge({ appliedOfferBasisPoints: 1000 }),
        charge({ appliedOfferBasisPoints: 0 }),
      ],
      lessonsCounted: 8,
      month: MONTH,
    });
    // 2% of 5000 (to the 12% cap) plus the full 5% of 5000.
    expect(saving?.savingMinor).toBe(350);
  });

  it('uses the rule in force at the start of the month and respects "off here"', () => {
    expect(
      monthlySavings({
        rows: [
          monthly(),
          monthly({ id: 'later', basisPoints: 2000, effectiveFrom: '2027-01-15' }),
        ],
        combinations: [],
        charges,
        lessonsCounted: 8,
        month: MONTH,
      })[0]?.offerId,
    ).toBe('monthly');
    expect(
      monthlySavings({
        rows: [
          monthly(),
          monthly({ id: 'off', scope: 'subject', subjectId: 'maths', enabled: false }),
        ],
        combinations: [],
        charges,
        lessonsCounted: 8,
        month: MONTH,
      }),
    ).toEqual([]);
  });

  it('rounds half up per lesson and skips free lessons', () => {
    const [saving] = monthlySavings({
      rows: [monthly({ basisPoints: 250 })],
      combinations: [],
      charges: [charge({ paidMinor: 1_020 }), charge({ paidMinor: 0 })],
      lessonsCounted: 8,
      month: MONTH,
    });
    // 2.5% of 1020 = 25.5 → 26.
    expect(saving?.savingMinor).toBe(26);
  });
});

describe('monthlyProgress', () => {
  it('reports expected lessons this month against the easiest rule on the child’s classes', () => {
    expect(
      monthlyProgress({
        rows: [
          monthly(),
          monthly({ id: 'maths', scope: 'subject', subjectId: 'maths', minCount: 6 }),
        ],
        scopes: [SCOPE],
        classes: [weekly('e1', 'MO'), weekly('e2', 'WE')],
        cancellations: [{ enrollmentId: 'e1', date: '2027-01-04', stillCounts: false }],
        today: '2027-01-12',
      }),
    ).toEqual({
      offerId: 'maths',
      label: 'Monthly lessons saving',
      basisPoints: 500,
      minCount: 6,
      month: MONTH,
      expected: 7,
    });
  });

  it('is null when no class has the offer on', () => {
    expect(
      monthlyProgress({
        rows: [monthly({ enabled: false })],
        scopes: [SCOPE],
        classes: [weekly('e1', 'MO')],
        cancellations: [],
        today: '2027-01-12',
      }),
    ).toBeNull();
  });
});
