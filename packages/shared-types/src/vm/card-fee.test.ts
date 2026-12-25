import { describe, expect, it } from 'vitest';
import {
  cardFeeChargedTodayLabel,
  cardFeeFor,
  cardFeeSentence,
  describeCardFeePolicy,
} from './card-fee';

const policy = {
  currency: 'USD',
  rateBasisPoints: 290,
  fixedMinor: 30,
  taxBasisPoints: 0,
  taxInclusive: false,
};

describe('card fee (ADR-035 phase 2)', () => {
  it('is round(total x rate) + fixed on the payment total', () => {
    // 2.9% of 100.00 is 2.90, plus 0.30.
    expect(cardFeeFor(10_000, policy)).toEqual({
      feeMinor: 320,
      taxMinor: 0,
      chargeMinor: 320,
    });
    // 2.9% of 12.35 is 0.35815, rounded to 0.36.
    expect(cardFeeFor(1235, policy).feeMinor).toBe(66);
  });

  it('adds the tax to the fee, or splits it out when tax is included', () => {
    expect(cardFeeFor(10_000, { ...policy, taxBasisPoints: 1000 })).toEqual({
      feeMinor: 320,
      taxMinor: 32,
      chargeMinor: 352,
    });
    expect(
      cardFeeFor(10_000, { ...policy, taxBasisPoints: 1000, taxInclusive: true }),
    ).toEqual({ feeMinor: 291, taxMinor: 29, chargeMinor: 320 });
  });

  it('charges nothing without a policy or an amount', () => {
    const none = { feeMinor: 0, taxMinor: 0, chargeMinor: 0 };
    expect(cardFeeFor(10_000, null)).toEqual(none);
    expect(cardFeeFor(0, policy)).toEqual(none);
    expect(cardFeeFor(10_000, { ...policy, rateBasisPoints: 0, fixedMinor: 0 })).toEqual(
      none,
    );
  });

  it('describes the policy for families', () => {
    expect(describeCardFeePolicy(policy)).toBe('2.9% + USD 0.30 per card payment');
    expect(
      describeCardFeePolicy({ ...policy, fixedMinor: 0, taxBasisPoints: 1500 }),
    ).toBe('2.9% per card payment, plus tax');
    expect(
      describeCardFeePolicy({
        ...policy,
        rateBasisPoints: 0,
        taxBasisPoints: 1000,
        taxInclusive: true,
      }),
    ).toBe('USD 0.30 per card payment, tax included');
  });
});

describe('card fee sentences, shared by web and mobile (ADR-035 phase 2b)', () => {
  const taxed = { ...policy, taxBasisPoints: 1000, taxLabel: 'GST' };
  const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;

  it('names the fee and the total, or how the fee is worked out', () => {
    expect(cardFeeSentence(taxed, 3000, 'Paying by card', money)).toBe(
      'Paying by card adds a $1.29 card processing fee including tax, so the card is charged $31.29.',
    );
    expect(cardFeeSentence(taxed, null, 'Each automatic charge', money)).toBe(
      'Each automatic charge adds a card processing fee: 2.9% + $0.30 per card payment, plus tax.',
    );
  });

  it('labels what a booking charges today', () => {
    expect(cardFeeChargedTodayLabel(4500, null, money)).toBe('Charged today: $45.00');
    expect(cardFeeChargedTodayLabel(3000, taxed, money)).toBe(
      'Charged today: $31.29, including a $1.29 card processing fee and its tax. $30.00 becomes credit.',
    );
  });
});
