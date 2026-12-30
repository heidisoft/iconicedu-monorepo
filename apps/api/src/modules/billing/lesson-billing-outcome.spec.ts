import { resolveLessonBillingOutcome } from './lesson-billing-outcome';

const confirmed = {
  status: 'confirmed' as const,
  resolvedAt: new Date('2026-12-15T18:00:00Z'),
  verifiedMinutes: null,
};
const base = {
  billingDate: '2026-12-15',
  billingStartDate: '2026-12-15',
  scheduledMinutes: 60,
  now: new Date('2026-12-15T18:01:01Z'),
  completions: [confirmed],
  shortLessonPolicy: 'cover_up' as const,
  lateCancellationBillable: true,
  noShowBillable: true,
};

describe('resolveLessonBillingOutcome', () => {
  it('excludes historical lessons before considering completion', () => {
    expect(resolveLessonBillingOutcome({ ...base, billingDate: '2026-12-14' })).toEqual({
      status: 'outside_billing',
    });
  });

  it('waits through the undo window and honors a dispute over confirmation', () => {
    expect(
      resolveLessonBillingOutcome({ ...base, now: new Date('2026-12-15T18:01:00Z') }),
    ).toEqual({ status: 'waiting' });
    expect(
      resolveLessonBillingOutcome({
        ...base,
        completions: [confirmed, { ...confirmed, status: 'disputed' }],
      }),
    ).toEqual({ status: 'on_hold' });
  });

  it('holds what attendance staff recorded until billing staff decide after it (ADR-044)', () => {
    const answered = {
      ...base,
      now: new Date('2026-12-16T18:00:00Z'),
      attendanceAnsweredAt: new Date('2026-12-15T19:00:00Z'),
    };
    const decidedAt = (at: string) => ({
      resolvedAt: new Date(at),
      decision: { kind: 'did_not_happen' as const },
    });
    expect(resolveLessonBillingOutcome(answered)).toEqual({ status: 'on_hold' });
    expect(
      resolveLessonBillingOutcome({
        ...answered,
        staffResolution: decidedAt('2026-12-15T18:30:00Z'),
      }),
    ).toEqual({ status: 'on_hold' });
    expect(
      resolveLessonBillingOutcome({
        ...answered,
        staffResolution: decidedAt('2026-12-15T19:30:00Z'),
      }),
    ).toEqual({ status: 'not_billable' });
  });

  it('uses verified minutes for both short-lesson policies', () => {
    const input = {
      ...base,
      completions: [confirmed, { ...confirmed, verifiedMinutes: 45 }],
    };
    expect(resolveLessonBillingOutcome(input)).toEqual({
      status: 'billable',
      chargeMinutes: 60,
      coverUpMinutes: 15,
    });
    expect(
      resolveLessonBillingOutcome({ ...input, shortLessonPolicy: 'prorate' }),
    ).toEqual({
      status: 'billable',
      chargeMinutes: 45,
      coverUpMinutes: 0,
    });
  });

  it('uses the snapshot for late cancellations and excludes tutor cancellations', () => {
    expect(resolveLessonBillingOutcome({ ...base, cancellation: 'family_late' })).toEqual(
      {
        status: 'billable',
        chargeMinutes: 60,
        coverUpMinutes: 0,
      },
    );
    expect(resolveLessonBillingOutcome({ ...base, cancellation: 'tutor' })).toEqual({
      status: 'not_billable',
    });
  });

  it('applies the no-show snapshot only after staff resolve the dispute', () => {
    const input = {
      ...base,
      staffResolution: {
        resolvedAt: confirmed.resolvedAt,
        decision: { kind: 'student_absent' as const },
      },
    };
    expect(resolveLessonBillingOutcome(input)).toMatchObject({
      status: 'billable',
      chargeMinutes: 60,
    });
    expect(resolveLessonBillingOutcome({ ...input, noShowBillable: false })).toEqual({
      status: 'not_billable',
    });
    expect(
      resolveLessonBillingOutcome({
        ...input,
        completions: [{ ...confirmed, status: 'disputed' }],
      }),
    ).toEqual({ status: 'on_hold' });
  });

  it('lets a staff resolution close an earlier dispute, and a later dispute reopen it', () => {
    const resolution = {
      resolvedAt: new Date('2026-12-16T09:00:00Z'),
      decision: { kind: 'teacher_absent' as const },
    };
    const disputed = {
      ...confirmed,
      status: 'disputed' as const,
      disputedAt: new Date('2026-12-15T19:00:00Z'),
    };
    const later = { ...base, now: new Date('2026-12-16T09:02:00Z') };
    expect(
      resolveLessonBillingOutcome({
        ...later,
        completions: [confirmed, disputed],
        staffResolution: resolution,
      }),
    ).toEqual({ status: 'not_billable' });
    expect(
      resolveLessonBillingOutcome({
        ...later,
        completions: [
          confirmed,
          { ...disputed, disputedAt: new Date('2026-12-16T09:01:00Z') },
        ],
        staffResolution: resolution,
      }),
    ).toEqual({ status: 'on_hold' });
  });
});
