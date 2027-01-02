import { stripeTaxRate, taxLabel } from './stripe-tax-rate';

const result = {
  calculationId: 'taxcalc_1',
  amountMinor: 10_000_000,
  inclusive: false,
  taxMinor: 1_800_000,
  taxNames: ['VAT'],
};

describe('stripeTaxRate', () => {
  it('reads an exclusive rate as tax over the amount', () => {
    expect(stripeTaxRate(result)).toEqual({ basisPoints: 1_800, label: 'VAT' });
  });

  it('reads an inclusive rate as tax over the amount without it', () => {
    // 10,000,000 including 15% GST: net 8,695,652, tax 1,304,348.
    expect(
      stripeTaxRate({
        ...result,
        inclusive: true,
        taxMinor: 1_304_348,
        taxNames: ['GST'],
      }),
    ).toEqual({ basisPoints: 1_500, label: 'GST' });
  });

  it('combines stacked jurisdictions into one rate and label', () => {
    // US state 6.25% + city 2% on an exclusive amount.
    expect(
      stripeTaxRate({
        ...result,
        taxMinor: 825_000,
        taxNames: ['Sales Tax', 'City Tax', 'Sales Tax'],
      }),
    ).toEqual({ basisPoints: 825, label: 'Sales Tax + City Tax' });
  });

  it('gives a zero rate when Stripe collects no tax', () => {
    expect(stripeTaxRate({ ...result, taxMinor: 0, taxNames: [] })).toEqual({
      basisPoints: 0,
      label: 'Tax',
    });
  });

  it('refuses amounts Stripe could not have returned', () => {
    expect(() => stripeTaxRate({ ...result, taxMinor: -1 })).toThrow(RangeError);
    expect(() => stripeTaxRate({ ...result, amountMinor: 0 })).toThrow(RangeError);
    expect(() =>
      stripeTaxRate({ ...result, inclusive: true, taxMinor: 10_000_000 }),
    ).toThrow(RangeError);
  });
});

describe('taxLabel', () => {
  it('fits the 60-character label limit', () => {
    const label = taxLabel(['A'.repeat(40), 'B'.repeat(40)]);
    expect(label.length).toBeLessThanOrEqual(60);
    expect(label.endsWith('…')).toBe(true);
  });
});
