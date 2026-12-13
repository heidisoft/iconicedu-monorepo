import {
  cancellationPolicyOf,
  classifyCancellation,
  previewFamilySkip,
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

describe('previewFamilySkip', () => {
  it('uses the snapshot at the exact cutoff and excludes lessons that started', () => {
    const input = { lessonStartAt, policy, reservedMinor: 4500 };
    expect(previewFamilySkip({ ...input, now: at(-1) })).toMatchObject({
      billable: false,
      estimatedCreditReturnMinor: 4500,
    });
    expect(previewFamilySkip({ ...input, now: at(0) })).toMatchObject({
      billable: true,
      estimatedCreditReturnMinor: 0,
    });
    expect(previewFamilySkip({ ...input, now: lessonStartAt })).toBeNull();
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
