import type { TutorEarningsPeriodVM } from '@iconicedu/shared-types';
import { holdsLesson } from './lesson-answers';
import { buildPayoutReview, evidenceOf, payoutFingerprint } from './tutor-payout-review';

const nobody = {
  staff: false,
  family: false,
  tutor: false,
  cancelled: false,
  reported: false,
};
const lesson = { kind: 'lesson' as const };

const period = (pay: number, others: string[] = []) =>
  ({
    month: '2026-12',
    currency: 'USD',
    totals: { payableMinor: pay },
    payable: [
      { key: 'e|2026-12-01T10:00:00.000Z|lesson', kind: 'lesson', payMinor: pay },
    ],
    other: others.map((statusReason) => ({ statusReason })),
    adjustments: [],
  }) as unknown as TutorEarningsPeriodVM;

describe('who confirmed a paid lesson', () => {
  it.each([
    ['staff over everyone', { ...nobody, staff: true, family: true }, 'staff'],
    ['a parent over the tutor', { ...nobody, family: true, tutor: true }, 'family'],
    ['only the tutor', { ...nobody, tutor: true }, 'tutor_only'],
    ['a charged late cancellation', { ...nobody, cancelled: true }, 'not_needed'],
    ['nobody', undefined, 'nobody'],
  ])('%s', (_, evidence, expected) => {
    expect(evidenceOf(lesson, evidence)).toBe(expected);
  });

  it('needs none for a late cancellation share, and staff confirm cover-ups', () => {
    expect(evidenceOf({ kind: 'late_cancel' }, undefined)).toBe('not_needed');
    expect(evidenceOf({ kind: 'cover_up' }, undefined)).toBe('staff');
  });
});

describe('a payout review', () => {
  const review = (now: TutorEarningsPeriodVM, approved: TutorEarningsPeriodVM) =>
    buildPayoutReview({
      tutorProfileId: 't',
      tutorName: 'Sam',
      period: now,
      paidOutMinor: 0,
      evidence: new Map([
        ['e|2026-12-01T10:00:00.000Z', { ...nobody, tutor: true, reported: true }],
      ]),
      approval: {
        tutorProfileId: 't',
        currency: 'USD',
        fingerprint: payoutFingerprint(approved),
        approvedMinor: 4000n,
        note: null,
        approvedByName: 'Ada',
        createdAt: new Date('2027-01-02T00:00:00Z'),
      },
    });

  it('stops counting once a lesson or an amount changes, not when one is only waiting', () => {
    expect(review(period(4000), period(4000)).approval!.current).toBe(true);
    expect(review(period(3000), period(4000)).approval!.current).toBe(false);
    expect(
      review(period(4000, ['Awaiting confirmation']), period(4000)).approval!.current,
    ).toBe(true);
  });

  it('counts what is left unpaid and flags the lesson', () => {
    expect(
      review(
        period(4000, ['Awaiting confirmation', 'On hold until staff resolve it']),
        period(4000),
      ),
    ).toMatchObject({
      unconfirmedCount: 1,
      onHoldCount: 1,
      lessons: [{ evidence: 'tutor_only', reported: true }],
    });
  });
});

describe('lessons an attendance answer holds', () => {
  const answer = {
    outcome: 'completed',
    absentEnrollmentIds: ['b'],
    verifiedMinutes: null as number | null,
    withdrawn: false,
  };
  it.each([
    ['the student who missed it', answer, 'b', true],
    ['not their classmates', answer, 'a', false],
    ['everyone when it ran short', { ...answer, verifiedMinutes: 40 }, 'a', true],
    [
      'everyone when it did not happen',
      { ...answer, outcome: 'did_not_happen', absentEnrollmentIds: [] },
      'a',
      true,
    ],
    ['nobody once withdrawn', { ...answer, withdrawn: true }, 'b', false],
  ])('%s', (_, input, enrollment, expected) => {
    expect(holdsLesson(input, enrollment)).toBe(expected);
  });
});
