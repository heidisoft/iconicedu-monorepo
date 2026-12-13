import {
  cancellationPolicyOf,
  classifyCancellation,
  conflictsOf,
  reservationToRestore,
  resolutionOfCorrection,
} from './lesson-change-policy';

const lessonStartAt = new Date('2027-01-10T15:00:00.000Z');
const policy = cancellationPolicyOf({
  cancellationCutoffHours: 24,
  lateCancellationBillable: true,
  noShowBillable: true,
});
const at = (offsetMs: number) =>
  new Date(Date.parse('2027-01-09T15:00:00.000Z') + offsetMs);

describe('late-cancel allowance (#370)', () => {
  const generous = cancellationPolicyOf({
    cancellationCutoffHours: 24,
    lateCancellationBillable: true,
    lateCancelAllowancePerMonth: 2,
  });
  const cancel = (allowanceUsed: number, now = at(0), policyUsed = generous) =>
    classifyCancellation({
      cancelledBy: 'family',
      lessonStartAt,
      now,
      policy: policyUsed,
      allowanceUsed,
    });

  it('forgives late cancellations until the month is used up, then follows the policy', () => {
    expect(cancel(0)).toMatchObject({ covered: true, billable: false });
    expect(cancel(1)).toMatchObject({ covered: true, billable: false });
    expect(cancel(2)).toMatchObject({ covered: false, billable: true });
  });

  it('is not used by an on-time cancellation or once the lesson has started', () => {
    expect(cancel(0, at(-1))).toMatchObject({
      cancellation: 'family_on_time',
      covered: false,
    });
    expect(cancel(0, lessonStartAt)).toMatchObject({ covered: false, billable: true });
  });

  it('does nothing for classes booked without one', () => {
    expect(cancel(0, at(0), policy)).toMatchObject({ covered: false, billable: true });
  });
});

describe('classifyCancellation (TEST-004)', () => {
  it('is on time just before the cutoff and late at and after it', () => {
    expect(
      classifyCancellation({ cancelledBy: 'family', lessonStartAt, now: at(-1), policy }),
    ).toEqual({
      cancellation: 'family_on_time',
      cutoffAt: new Date('2027-01-09T15:00:00.000Z'),
      billable: false,
      covered: false,
    });
    expect(
      classifyCancellation({ cancelledBy: 'family', lessonStartAt, now: at(0), policy }),
    ).toMatchObject({ cancellation: 'family_late', billable: true });
    expect(
      classifyCancellation({
        cancelledBy: 'family',
        lessonStartAt,
        now: at(3_600_000),
        policy,
      }),
    ).toMatchObject({ cancellation: 'family_late', billable: true });
  });

  it('never charges a tutor cancellation, even after the cutoff', () => {
    expect(
      classifyCancellation({
        cancelledBy: 'tutor',
        lessonStartAt,
        now: at(3_600_000),
        policy,
      }),
    ).toMatchObject({ cancellation: 'tutor', billable: false });
  });

  it('charges a late family cancellation only when the snapshot says so', () => {
    const lenient = cancellationPolicyOf({ cancellationCutoffHours: 12 });
    expect(lenient).toEqual({
      cancellationCutoffHours: 12,
      lateCancellationBillable: false,
      noShowBillable: false,
      lateCancelAllowancePerMonth: 0,
      lateCancelMakeUpDays: 14,
      lateCancelTutorShareBps: 5000,
      lateMovesCount: false,
    });
    expect(
      classifyCancellation({
        cancelledBy: 'family',
        lessonStartAt,
        now: new Date('2027-01-10T14:00:00.000Z'),
        policy: lenient,
      }),
    ).toMatchObject({ cancellation: 'family_late', billable: false });
  });

  it('falls back to a 24-hour cutoff for bookings without one', () => {
    expect(cancellationPolicyOf({}).cancellationCutoffHours).toBe(24);
    expect(
      cancellationPolicyOf({ cancellationCutoffHours: -3 }).cancellationCutoffHours,
    ).toBe(24);
  });
});

describe('attendance corrections', () => {
  it('maps to the staff resolutions billing already understands', () => {
    expect(resolutionOfCorrection('completed')).toBe('delivered');
    expect(resolutionOfCorrection('no_show')).toBe('student_absent');
    expect(resolutionOfCorrection('tutor_absent')).toBe('teacher_absent');
    expect(resolutionOfCorrection('did_not_happen')).toBe('did_not_happen');
  });
});

describe('reservationToRestore', () => {
  it('puts back what the cancellation released when the credit is still there', () => {
    expect(
      reservationToRestore({
        reservedMinor: 0,
        releasedMinor: 4000,
        availableMinor: 5000,
      }),
    ).toBe(4000);
  });
  it('moves nothing when the lesson is still reserved or the credit was spent', () => {
    expect(
      reservationToRestore({
        reservedMinor: 4000,
        releasedMinor: 4000,
        availableMinor: 9000,
      }),
    ).toBe(0);
    expect(
      reservationToRestore({
        reservedMinor: 0,
        releasedMinor: 4000,
        availableMinor: 3999,
      }),
    ).toBe(0);
    expect(
      reservationToRestore({ reservedMinor: 0, releasedMinor: 0, availableMinor: 9000 }),
    ).toBe(0);
  });
});

describe('conflictsOf', () => {
  it('returns proposed lessons that overlap busy time, touching edges excluded', () => {
    const proposed = [
      { startAt: '2027-01-10T15:00:00Z', endAt: '2027-01-10T16:00:00Z' },
      { startAt: '2027-01-17T15:00:00Z', endAt: '2027-01-17T16:00:00Z' },
    ];
    const busy = [
      { startAt: '2027-01-10T16:00:00Z', endAt: '2027-01-10T17:00:00Z' },
      { startAt: '2027-01-17T15:30:00Z', endAt: '2027-01-17T16:30:00Z' },
    ];
    expect(conflictsOf(proposed, busy)).toEqual([proposed[1]]);
  });
});
