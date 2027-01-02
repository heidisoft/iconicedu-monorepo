import { quoteCreditPurchase } from './credit-quote';

describe('quoteCreditPurchase', () => {
  it.each([
    { amounts: [], available: 500, total: 0, applied: 0, purchase: 0 },
    { amounts: [4500], available: 1000, total: 4500, applied: 1000, purchase: 3500 },
    { amounts: [4500, 4500], available: 9000, total: 9000, applied: 9000, purchase: 0 },
    {
      amounts: [0, 4500, 4500, 4500, 4500],
      available: 5000,
      total: 18000,
      applied: 5000,
      purchase: 13000,
    },
  ])('nets uncovered amounts $amounts against $available', (row) => {
    expect(
      quoteCreditPurchase(
        row.amounts.map((uncoveredMinor) => ({ uncoveredMinor })),
        row.available,
      ),
    ).toEqual({
      uncoveredMinor: row.total,
      availableCreditAppliedMinor: row.applied,
      purchaseMinor: row.purchase,
    });
  });

  it.each([
    { amounts: [4500], available: -1 },
    { amounts: [4500], available: 1.5 },
    { amounts: [-1], available: 0 },
    { amounts: [NaN], available: 0 },
    { amounts: [Number.MAX_SAFE_INTEGER, 1], available: 0 },
  ])('rejects invalid or overflowing amounts %o', ({ amounts, available }) => {
    expect(() =>
      quoteCreditPurchase(
        amounts.map((uncoveredMinor) => ({ uncoveredMinor })),
        available,
      ),
    ).toThrow(RangeError);
  });
});
