import {
  describePriceBreakdown,
  familyCheckoutLines,
  priceBreakdownMetadata,
} from './stripe-connect.gateway';

const breakdown = {
  discounts: [
    { label: 'Sibling discount', amountMinor: 500 },
    { label: 'Introductory offer', amountMinor: 0 },
  ],
  taxMinor: 900,
  taxLabel: 'GST',
  creditAppliedMinor: 1_000,
};

describe('Stripe price breakdown (ADR-009)', () => {
  it('describes discounts, tax and credit in one line', () => {
    expect(describePriceBreakdown('usd', breakdown)).toBe(
      'Includes Sibling discount −USD 5.00 · GST USD 9.00 · Credit applied −USD 10.00',
    );
  });

  it('shows nothing when there is nothing to show', () => {
    expect(describePriceBreakdown('USD', undefined)).toBeNull();
    expect(
      describePriceBreakdown('USD', { discounts: [], taxMinor: 0, taxLabel: null }),
    ).toBeNull();
  });

  it('keeps totals as metadata for the Dashboard', () => {
    expect(priceBreakdownMetadata(breakdown)).toEqual({
      discount_minor: '500',
      tax_minor: '900',
      tax_label: 'GST',
      credit_applied_minor: '1000',
    });
    expect(priceBreakdownMetadata(undefined)).toEqual({});
  });
});

describe('familyCheckoutLines', () => {
  const base = {
    paymentId: 'payment-1',
    accountId: 'acct_1',
    amountMinor: 3_000,
    currency: 'USD',
    description: '2 items',
    successUrl: 'https://example.test/ok',
    cancelUrl: 'https://example.test/cancel',
  };

  it('itemizes each bill or lesson when the lines add up to the total', () => {
    const lines = familyCheckoutLines({
      ...base,
      lines: [
        { name: 'November bill #4', amountMinor: 2_000 },
        { name: 'Maya: lesson on 2026-12-02', amountMinor: 1_000 },
      ],
    });
    expect(
      lines.map((line) => [
        line.price_data.product_data.name,
        line.price_data.unit_amount,
      ]),
    ).toEqual([
      ['November bill #4', 2_000],
      ['Maya: lesson on 2026-12-02', 1_000],
    ]);
  });

  it('falls back to one line when the lines do not add up', () => {
    const lines = familyCheckoutLines({
      ...base,
      lines: [
        { name: 'November bill #4', amountMinor: 2_000 },
        { name: 'Maya: lesson on 2026-12-02', amountMinor: 999 },
      ],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.price_data).toEqual({
      currency: 'usd',
      unit_amount: 3_000,
      product_data: { name: '2 items' },
    });
  });
});
