import { classShareOn, isAwayOn, type EnrollmentAbsence } from './class-pay-share';
import { shareOfClassPay } from './lesson-price';

const at = (day: number) => new Date(`2027-01-${String(day).padStart(2, '0')}T12:00:00Z`);
const pause = (from: string, until: string | null, day = 1): EnrollmentAbsence => ({
  kind: 'pause',
  effectiveFrom: from,
  resumeOn: until,
  createdAt: at(day),
});

describe('isAwayOn (ADR-042 §4)', () => {
  it('is away from the pause date until the day lessons resume', () => {
    const changes = [pause('2027-02-01', '2027-02-15')];
    expect(isAwayOn(changes, '2027-01-31')).toBe(false);
    expect(isAwayOn(changes, '2027-02-01')).toBe(true);
    expect(isAwayOn(changes, '2027-02-14')).toBe(true);
    expect(isAwayOn(changes, '2027-02-15')).toBe(false);
  });

  it('comes back early when staff resume the class, and leaves for good on withdrawal', () => {
    const resumed = [
      pause('2027-02-01', '2027-03-01'),
      { kind: 'resume', effectiveFrom: '2027-02-10', createdAt: at(2) },
    ];
    expect(isAwayOn(resumed, '2027-02-09')).toBe(true);
    expect(isAwayOn(resumed, '2027-02-10')).toBe(false);
    const left = [{ kind: 'withdrawal', effectiveFrom: '2027-02-10', createdAt: at(3) }];
    expect(isAwayOn(left, '2027-02-09')).toBe(false);
    expect(isAwayOn(left, '2028-01-01')).toBe(true);
  });

  it('keeps a pause made after a resume', () => {
    const changes = [
      pause('2027-02-01', '2027-03-01', 1),
      { kind: 'resume', effectiveFrom: '2027-02-10', createdAt: at(2) },
      pause('2027-02-20', '2027-03-10', 3),
    ];
    expect(isAwayOn(changes, '2027-02-12')).toBe(false);
    expect(isAwayOn(changes, '2027-03-05')).toBe(true);
  });
});

describe('classShareOn (ADR-042 §4)', () => {
  const student = (
    id: string,
    billingStartDate: string,
    absences: EnrollmentAbsence[] = [],
  ) => ({ id, billingStartDate, absences });

  it('splits between the students in billing on the date, not today', () => {
    const enrollments = [
      student('a', '2027-01-01'),
      student('b', '2027-02-01'),
      student('c', '2027-01-01', [pause('2027-03-01', '2027-04-01')]),
    ];
    expect(classShareOn(enrollments, 'a', '2027-01-15')).toEqual({ count: 2, index: 0 });
    expect(classShareOn(enrollments, 'c', '2027-01-15')).toEqual({ count: 2, index: 1 });
    expect(classShareOn(enrollments, 'c', '2027-02-15')).toEqual({ count: 3, index: 2 });
    expect(classShareOn(enrollments, 'b', '2027-03-15')).toEqual({ count: 2, index: 1 });
    // Not in billing that day: no share of their own.
    expect(classShareOn(enrollments, 'b', '2027-01-15')).toBeNull();
    expect(classShareOn(enrollments, 'c', '2027-03-15')).toBeNull();
  });

  it('splits nothing for one student', () => {
    expect(classShareOn([student('a', '2027-01-01')], 'a', '2027-01-15')).toBeNull();
  });

  it('gives the leftover minor units to the first students, and always adds up', () => {
    const shares = [0, 1, 2].map((index) => shareOfClassPay(1000n, { count: 3, index }));
    expect(shares).toEqual([334n, 333n, 333n]);
  });
});
