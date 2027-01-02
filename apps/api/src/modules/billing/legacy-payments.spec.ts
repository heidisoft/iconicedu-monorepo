import {
  csvRecords,
  importStatusOf,
  LegacyPaymentProblem,
  majorToMinor,
  parseCsv,
  planLegacySplit,
} from './legacy-payments';

describe('legacy Stripe payment rules (TASK-042)', () => {
  const base = {
    amountMinor: 10000,
    refundedMinor: 0,
    verification: 'stripe_verified' as const,
  };

  it('keeps the unused part as credit and the rest as history', () => {
    expect(planLegacySplit({ ...base, allocation: 'credit', creditMinor: 4500 })).toEqual(
      {
        billAppliedMinor: 0,
        creditMinor: 4500,
        historicalMinor: 5500,
      },
    );
    expect(planLegacySplit({ ...base, allocation: 'credit' })).toMatchObject({
      creditMinor: 10000,
    });
  });

  it('nets refunds before anything becomes credit', () => {
    expect(
      planLegacySplit({ ...base, refundedMinor: 2500, allocation: 'credit' }),
    ).toEqual({ billAppliedMinor: 0, creditMinor: 7500, historicalMinor: 0 });
    // Fully refunded: history only, whatever staff chose.
    expect(
      planLegacySplit({ ...base, refundedMinor: 10000, allocation: 'credit' }),
    ).toEqual({ billAppliedMinor: 0, creditMinor: 0, historicalMinor: 0 });
    expect(() =>
      planLegacySplit({ ...base, refundedMinor: 10001, allocation: 'history' }),
    ).toThrow(LegacyPaymentProblem);
  });

  it('pays what a bill still owes and keeps the rest as credit', () => {
    expect(
      planLegacySplit({ ...base, allocation: 'bill', billOutstandingMinor: 9000 }),
    ).toEqual({ billAppliedMinor: 9000, creditMinor: 1000, historicalMinor: 0 });
    expect(() =>
      planLegacySplit({ ...base, allocation: 'bill', billOutstandingMinor: 0 }),
    ).toThrow('nothing left to pay');
  });

  it('never lets an unverified payment become credit', () => {
    expect(() =>
      planLegacySplit({ ...base, verification: 'unverified', allocation: 'credit' }),
    ).toThrow('evidence');
    expect(
      planLegacySplit({ ...base, verification: 'unverified', allocation: 'history' }),
    ).toEqual({ billAppliedMinor: 0, creditMinor: 0, historicalMinor: 10000 });
  });

  it('labels import rows ready, partial or refunded', () => {
    expect(
      importStatusOf(100, 0, {
        billAppliedMinor: 0,
        creditMinor: 100,
        historicalMinor: 0,
      }),
    ).toBe('ready');
    expect(
      importStatusOf(100, 0, {
        billAppliedMinor: 0,
        creditMinor: 40,
        historicalMinor: 60,
      }),
    ).toBe('partial');
    expect(
      importStatusOf(100, 100, {
        billAppliedMinor: 0,
        creditMinor: 0,
        historicalMinor: 0,
      }),
    ).toBe('refunded');
  });

  it('parses money in major units by currency', () => {
    expect(majorToMinor('45.00', 'USD')).toBe(4500);
    expect(majorToMinor('1,200.5', 'USD')).toBe(120050);
    expect(majorToMinor('500', 'JPY')).toBe(500);
    expect(majorToMinor('5.5', 'JPY')).toBeNull();
    expect(majorToMinor('abc', 'USD')).toBeNull();
  });

  it('parses quoted CSV cells and keys rows by header', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
    expect(csvRecords('Transaction_ID,allocation,ignored\npi_1,credit,zzz\n')).toEqual([
      { line: 2, record: { transaction_id: 'pi_1', allocation: 'credit' } },
    ]);
    expect(() => csvRecords('amount\n1')).toThrow('transaction_id');
  });
});
