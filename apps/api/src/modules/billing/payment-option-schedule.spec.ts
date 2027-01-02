import {
  defaultSwitchDate,
  isPastLesson,
  pastLessonsChanges,
  paymentOptionOn,
  switchRefusal,
  type PaymentOptionChange,
} from './payment-option-schedule';

const changes: PaymentOptionChange[] = [
  { toOption: 'pay_after', effectiveFrom: '2027-02-01' },
  { toOption: 'lesson_credit', effectiveFrom: '2027-05-01' },
];

describe('payment option schedule', () => {
  it.each([
    ['2027-01-31', 'lesson_credit'],
    ['2027-02-01', 'pay_after'],
    ['2027-04-30', 'pay_after'],
    ['2027-05-01', 'lesson_credit'],
  ])('a lesson on %s is %s', (date, option) => {
    expect(paymentOptionOn('lesson_credit', changes, date)).toBe(option);
  });

  it('does not depend on the order switches are read in', () => {
    expect(paymentOptionOn('lesson_credit', [...changes].reverse(), '2027-06-01')).toBe(
      'lesson_credit',
    );
  });

  it('defaults a switch to the next 1st', () => {
    expect(defaultSwitchDate('2027-01-01')).toBe('2027-02-01');
    expect(defaultSwitchDate('2027-12-15')).toBe('2028-01-01');
  });

  const base = {
    today: '2027-01-10',
    effectiveFrom: '2027-02-01',
    toOption: 'pay_after' as const,
    booked: 'lesson_credit' as const,
    changes: [] as PaymentOptionChange[],
    status: 'active',
  };

  it('allows a switch from today onward that changes the option', () => {
    expect(switchRefusal(base)).toBe(null);
    expect(switchRefusal({ ...base, effectiveFrom: '2027-01-10' })).toBe(null);
  });

  it.each([
    [{ effectiveFrom: '2027-01-09' }, 'effective_date_past'],
    [{ toOption: 'lesson_credit' as const }, 'no_change'],
    [
      { changes: [{ toOption: 'pay_after' as const, effectiveFrom: '2027-03-01' }] },
      'later_switch_exists',
    ],
    [{ status: 'withdrawn' }, 'classroom_not_active'],
  ])('refuses %o as %s', (overrides, refusal) => {
    expect(switchRefusal({ ...base, ...overrides })).toBe(refusal);
  });

  it('pays lessons from before regular billing as staff chose (ADR-045)', () => {
    const start = pastLessonsChanges({
      booked: 'lesson_credit',
      regularBillingFrom: '2027-01-15',
      pastLessonsPayment: 'bill',
    });
    expect(paymentOptionOn('lesson_credit', start, '2027-01-14')).toBe('pay_after');
    expect(paymentOptionOn('lesson_credit', start, '2027-01-15')).toBe('lesson_credit');
    expect(isPastLesson(start, '2027-01-14')).toBe(true);
    expect(isPastLesson(start, '2027-01-15')).toBe(false);
    expect(isPastLesson([], '2027-01-14')).toBe(false);
    // The class's own start is not a switch: one can begin on it, but not before it.
    expect(
      switchRefusal({ ...base, changes: start, effectiveFrom: '2027-01-15' }),
    ).toBeNull();
    expect(switchRefusal({ ...base, changes: start, effectiveFrom: '2027-01-14' })).toBe(
      'later_switch_exists',
    );
  });
});
