import type { EnrollmentChangeInput } from '@iconicedu/shared-types';
import {
  enrollmentChangeRefusal,
  planReservationMoves,
  weekdayOf,
} from './enrollment-change-plan';

const current = {
  tutorProfileId: 'tutor-a',
  subjectId: 'math',
  familyId: 'family-a',
  currency: 'USD',
};
const refusal = (change: EnrollmentChangeInput, extra: Record<string, unknown> = {}) =>
  enrollmentChangeRefusal({
    change,
    today: '2027-01-05',
    status: 'active',
    current,
    ...extra,
  });

describe('enrollmentChangeRefusal', () => {
  it('never starts a change in the past or on an inactive classroom', () => {
    expect(
      refusal({ kind: 'tutor', effectiveFrom: '2027-01-04', tutorProfileId: 'tutor-b' }),
    ).toBe('effective_date_past');
    expect(
      refusal(
        { kind: 'tutor', effectiveFrom: '2027-01-05', tutorProfileId: 'tutor-b' },
        { status: 'withdrawn' },
      ),
    ).toBe('classroom_not_active');
  });

  it('needs the detail for each kind and a real change', () => {
    expect(refusal({ kind: 'tutor', effectiveFrom: '2027-01-05' })).toBe(
      'missing_detail',
    );
    expect(
      refusal({ kind: 'tutor', effectiveFrom: '2027-01-05', tutorProfileId: 'tutor-a' }),
    ).toBe('no_change');
    expect(
      refusal({ kind: 'tutor', effectiveFrom: '2027-01-05', tutorProfileId: 'tutor-b' }),
    ).toBeNull();
    expect(
      refusal({ kind: 'pause', effectiveFrom: '2027-01-05', resumeOn: '2027-01-05' }),
    ).toBe('missing_detail');
    expect(
      refusal({ kind: 'pause', effectiveFrom: '2027-01-05', resumeOn: '2027-01-19' }),
    ).toBeNull();
    expect(refusal({ kind: 'withdrawal', effectiveFrom: '2027-01-05' })).toBe(
      'missing_detail',
    );
    expect(
      refusal({ kind: 'withdrawal', effectiveFrom: '2027-01-05', creditChoice: 'keep' }),
    ).toBeNull();
  });

  it('moves an active or paused class to another currency (ADR-035)', () => {
    const move = { kind: 'billing_currency' as const, effectiveFrom: '2027-01-05' };
    expect(refusal(move)).toBe('missing_detail');
    expect(refusal({ ...move, currency: 'USD' })).toBe('no_change');
    expect(refusal({ ...move, currency: 'AUD' })).toBeNull();
    expect(refusal({ ...move, currency: 'AUD' }, { status: 'paused' })).toBeNull();
    expect(refusal({ ...move, currency: 'AUD' }, { status: 'withdrawn' })).toBe(
      'classroom_not_active',
    );
    // Other changes still need an active class.
    expect(
      refusal(
        { kind: 'tutor', effectiveFrom: '2027-01-05', tutorProfileId: 'tutor-b' },
        { status: 'paused' },
      ),
    ).toBe('classroom_not_active');
  });

  it('only reassigns billing to a family the learner belongs to (DEP-006)', () => {
    const change = {
      kind: 'billing_family',
      effectiveFrom: '2027-02-01',
      billingFamilyId: 'family-b',
    } as const;
    expect(refusal(change, { eligibleFamilyIds: ['family-a'] })).toBe('missing_detail');
    expect(refusal(change, { eligibleFamilyIds: ['family-a', 'family-b'] })).toBeNull();
    expect(
      refusal(
        { ...change, billingFamilyId: 'family-a' },
        { eligibleFamilyIds: ['family-a'] },
      ),
    ).toBe('no_change');
  });

  it('keeps a new time on or after the effective date', () => {
    const change = {
      kind: 'time',
      effectiveFrom: '2027-01-10',
      newStartAt: '2027-01-12T16:00:00Z',
      newEndAt: '2027-01-12T17:00:00Z',
    } as const;
    expect(refusal(change, { newStartLocalDate: '2027-01-12' })).toBeNull();
    expect(refusal(change, { newStartLocalDate: '2027-01-09' })).toBe('missing_detail');
    expect(
      refusal(
        { ...change, newEndAt: change.newStartAt },
        { newStartLocalDate: '2027-01-12' },
      ),
    ).toBe('missing_detail');
  });
});

describe('planReservationMoves', () => {
  it('moves each released reservation onto the replacement lesson in order', () => {
    const keys = [
      '2027-01-12T16:00:00Z',
      '2027-01-19T16:00:00Z',
      '2027-01-26T16:00:00Z',
    ].map((key) => ({ occurrenceKey: new Date(key) }));
    expect(
      planReservationMoves([{ reservedMinor: 4000 }, { reservedMinor: 0 }], keys),
    ).toEqual([{ occurrenceKey: keys[0]!.occurrenceKey, amountMinor: 4000 }]);
  });
});

it('reads the iCalendar weekday of a local date', () => {
  expect(weekdayOf('2027-01-12')).toBe('TU');
});
