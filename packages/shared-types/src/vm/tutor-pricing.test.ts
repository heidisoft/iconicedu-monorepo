import { describe, expect, it } from 'vitest';
import {
  describeOwnPayRequest,
  payRequestSummary,
  type TutorPayRequestVM,
} from './tutor-pricing';

const money = (amount: number, currency: string) => `${currency} ${amount / 100}`;
const request = (overrides: Partial<TutorPayRequestVM> = {}): TutorPayRequestVM => ({
  id: 'request-1',
  tutorProfileId: 'tutor-1',
  tutorDisplayName: 'Nimal',
  currency: 'LKR',
  hourlyRateMinor: 200_000,
  lines: [],
  needsReview: false,
  note: null,
  status: 'pending',
  createdAt: '2037-12-10T12:00:00.000Z',
  decidedAt: null,
  decisionReason: null,
  approvedCurrency: null,
  approvedHourlyRateMinor: null,
  approvedEffectiveMonth: null,
  billingCurrency: 'USD',
  ...overrides,
});

describe('describeOwnPayRequest', () => {
  it('tells the tutor a request is waiting and their current rates still apply', () => {
    expect(describeOwnPayRequest(request(), money)).toBe(
      'You asked to be paid LKR 2000 an hour. The academy will review it with you; until then the rates below apply.',
    );
  });

  it('says why a rate with no range waits for the academy (ADR-043 §2)', () => {
    expect(describeOwnPayRequest(request({ needsReview: true }), money)).toContain(
      'as it has no range in this currency yet',
    );
  });

  it('shows the month the approved pay starts', () => {
    expect(
      describeOwnPayRequest(
        request({ status: 'approved', approvedEffectiveMonth: '2038-01' }),
        money,
      ),
    ).toBe(
      "Your pay was approved from January 2038. The rates below are what you're paid.",
    );
  });

  it('gives the reason for a decline, and nothing for a replaced request', () => {
    expect(
      describeOwnPayRequest(
        request({ status: 'declined', decisionReason: 'Above the range for Algebra' }),
        money,
      ),
    ).toBe(
      'Your request to be paid LKR 2000 an hour was declined: Above the range for Algebra. Talk to the academy about your pay.',
    );
    expect(describeOwnPayRequest(request({ status: 'replaced' }), money)).toBeNull();
  });
});

describe('payRequestSummary', () => {
  it('lists the general rate, then each different one', () => {
    const middleSchool = {
      subjectId: 'math',
      subject: 'Math',
      gradeIds: ['grade_6', 'grade_7', 'grade_8'],
      hourlyRateMinor: 300_000,
    };
    expect(payRequestSummary(request({ lines: [middleSchool] }), money)).toEqual([
      'LKR 2000 an hour',
      'Math, Middle school (Grade 6 to Grade 8): LKR 3000 an hour',
    ]);
    expect(
      payRequestSummary(
        request({
          hourlyRateMinor: null,
          lines: [{ ...middleSchool, gradeIds: null }],
        }),
        money,
      ),
    ).toEqual(['Math, all grades: LKR 3000 an hour']);
  });
});
