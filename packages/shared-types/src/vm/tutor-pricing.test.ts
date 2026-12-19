import { describe, expect, it } from 'vitest';
import { describeOwnPayRequest, type TutorPayRequestVM } from './tutor-pricing';

const money = (amount: number, currency: string) => `${currency} ${amount / 100}`;
const request = (overrides: Partial<TutorPayRequestVM> = {}): TutorPayRequestVM => ({
  id: 'request-1',
  tutorProfileId: 'tutor-1',
  tutorDisplayName: 'Nimal',
  currency: 'LKR',
  hourlyRateMinor: 200_000,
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

  it('shows the approved pay and month, and what was asked when staff changed it', () => {
    const decided = {
      status: 'approved' as const,
      approvedCurrency: 'LKR',
      approvedEffectiveMonth: '2038-01',
    };
    expect(
      describeOwnPayRequest(
        request({ ...decided, approvedHourlyRateMinor: 180_000 }),
        money,
      ),
    ).toBe(
      "Your pay of LKR 1800 an hour was approved from January 2038 (you asked for LKR 2000 an hour). Each subject's rate below is that for its lesson length.",
    );
    expect(
      describeOwnPayRequest(
        request({ ...decided, approvedHourlyRateMinor: 200_000 }),
        money,
      ),
    ).toBe(
      "Your pay of LKR 2000 an hour was approved from January 2038. Each subject's rate below is that for its lesson length.",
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
