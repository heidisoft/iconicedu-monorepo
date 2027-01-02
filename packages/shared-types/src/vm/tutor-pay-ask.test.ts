import { describe, expect, it } from 'vitest';
import { buildPayRequest, gradeChoices, payRangeText } from './tutor-pay-ask';

const money = (amount: number, currency: string) => `${currency} ${amount / 100}`;
const toMinor = (value: string) => (Number(value) > 0 ? Number(value) * 100 : null);
const options = {
  ranges: [{ currency: 'USD', minimumMinor: 1000, maximumMinor: 2000 }],
  canAsk: true,
};
const context = { options, choices: gradeChoices(['grade_6']), toMinor, money };
const line = (grades: string, rate: string) => ({
  key: grades,
  subject: 'Math',
  grades,
  rate,
});

describe('asking for pay at sign-up (ADR-043 §2)', () => {
  it('sends one rate, and different ones by grade range', () => {
    expect(buildPayRequest({ currency: 'USD', rate: '15', lines: [] }, context)).toEqual({
      payRequest: { currency: 'USD', hourlyRateMinor: 1500 },
    });
    expect(
      buildPayRequest(
        { currency: 'USD', rate: '12', lines: [line('Middle school', '15')] },
        context,
      ),
    ).toEqual({
      payRequest: {
        currency: 'USD',
        hourlyRateMinor: 1200,
        lines: [
          {
            subject: 'Math',
            gradeIds: ['grade_6', 'grade_7', 'grade_8'],
            hourlyRateMinor: 1500,
          },
        ],
      },
    });
  });

  it('refuses a rate outside the range, and two rates for one grade', () => {
    expect(buildPayRequest({ currency: 'USD', rate: '25', lines: [] }, context)).toEqual({
      error: 'The academy pays USD 10 to USD 20 an hour. Enter a rate in that range.',
    });
    expect(
      buildPayRequest(
        {
          currency: 'USD',
          rate: '12',
          lines: [line('Middle school', '15'), line('grade_6', '16')],
        },
        context,
      ),
    ).toEqual({ error: 'Math has two rates for the same grade.' });
  });

  it('takes any rate in a currency with no range, and says it will be reviewed', () => {
    expect(
      buildPayRequest({ currency: 'LKR', rate: '2000', lines: [] }, context),
    ).toEqual({ payRequest: { currency: 'LKR', hourlyRateMinor: 200_000 } });
    expect(payRangeText(options, 'LKR', money)).toContain('they’ll review it');
    expect(payRangeText(null, 'LKR', money)).toBeNull();
  });
});
