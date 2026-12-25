import { cardFeeColumns, cardFeeLines, cardFeeOn, chargedMinor } from './card-fee';
import { cardFeeRefundFor } from './credit-refunds.service';

const policy = {
  currency: 'USD',
  rateBasisPoints: 290,
  fixedMinor: 30,
  taxBasisPoints: 1000,
  taxInclusive: false,
  taxLabel: 'GST',
};

describe('card fee (ADR-035)', () => {
  it('adds nothing without a policy', () => {
    expect(cardFeeOn(3000, null)).toEqual({ feeMinor: 0, taxMinor: 0, chargeMinor: 0 });
    expect(cardFeeLines({ cardFeeMinor: 0n, cardFeeTaxMinor: 0n })).toEqual([]);
  });

  it('stores the fee and its tax, and charges the amount plus both', () => {
    const fee = cardFeeOn(3000, policy);
    expect(cardFeeColumns(fee)).toEqual({ cardFeeMinor: 117n, cardFeeTaxMinor: 12n });
    expect(chargedMinor({ amountMinor: 3000n, ...cardFeeColumns(fee) })).toBe(3129);
    expect(chargedMinor({ amountMinor: 3000n })).toBe(3000);
  });

  it('shows the fee and its tax as their own checkout lines', () => {
    expect(cardFeeLines({ cardFeeMinor: 117n, cardFeeTaxMinor: 12n }, 'GST')).toEqual([
      { name: 'Card processing fee', amountMinor: 117 },
      { name: 'GST on card processing fee', amountMinor: 12 },
    ]);
    expect(cardFeeLines({ cardFeeMinor: 117n, cardFeeTaxMinor: 12n })).toEqual([
      { name: 'Card processing fee', amountMinor: 117 },
      { name: 'Tax on card processing fee', amountMinor: 12 },
    ]);
    expect(cardFeeLines({ cardFeeMinor: 117n, cardFeeTaxMinor: 0n })).toEqual([
      { name: 'Card processing fee', amountMinor: 117 },
    ]);
  });

  it('returns the fee only with a whole payment, and only when staff include it', () => {
    const payment = { amountMinor: 3000, cardFeeChargedMinor: 129 };
    expect(cardFeeRefundFor(payment, 3000, true)).toBe(129);
    expect(cardFeeRefundFor(payment, 1200, true)).toBe(0);
    expect(cardFeeRefundFor(payment, 3000, false)).toBe(0);
    expect(
      cardFeeRefundFor({ amountMinor: 3000, cardFeeChargedMinor: 0 }, 3000, true),
    ).toBe(0);
    expect(cardFeeRefundFor(null, 3000, true)).toBe(0);
    // Phase 2b: the portion that finishes the payment returns the fee, once.
    const earlier = { refundedMinor: 1200, cardFeeRefundedMinor: 0 };
    expect(cardFeeRefundFor(payment, 1800, true, earlier)).toBe(129);
    expect(cardFeeRefundFor(payment, 1000, true, earlier)).toBe(0);
    expect(
      cardFeeRefundFor(payment, 1800, true, {
        refundedMinor: 1200,
        cardFeeRefundedMinor: 129,
      }),
    ).toBe(0);
  });
});
