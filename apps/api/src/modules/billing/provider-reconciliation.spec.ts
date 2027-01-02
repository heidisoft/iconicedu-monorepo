import {
  compareProviderActivity,
  reconciliationDay,
  type LedgerActivity,
} from './provider-reconciliation';

const from = new Date('2026-12-05T00:00:00Z');
const to = new Date('2026-12-06T00:00:00Z');

function payment(id: string, amountMinor: number, at: string): LedgerActivity {
  return {
    objectKind: 'payment',
    id,
    amountMinor,
    currency: 'USD',
    occurredAt: new Date(at),
  };
}

describe('reconciliationDay', () => {
  it('is the previous UTC day', () => {
    expect(reconciliationDay(new Date('2026-12-06T03:15:00Z'))).toEqual({
      runDate: '2026-12-05',
      from,
      to,
    });
  });
});

describe('compareProviderActivity', () => {
  it('reports nothing when both sides agree', () => {
    const items = [payment('pi_1', 5000, '2026-12-05T10:00:00Z')];
    expect(compareProviderActivity({ provider: items, ledger: items, from, to })).toEqual(
      [],
    );
  });

  it('reports a payment billing never recorded', () => {
    const differences = compareProviderActivity({
      provider: [payment('pi_1', 5000, '2026-12-05T10:00:00Z')],
      ledger: [],
      from,
      to,
    });
    expect(differences).toEqual([
      expect.objectContaining({
        kind: 'missing_in_ledger',
        providerObjectId: 'pi_1',
        providerAmountMinor: 5000,
        ledgerAmountMinor: null,
      }),
    ]);
  });

  it('reports a recorded payment the provider does not have', () => {
    const differences = compareProviderActivity({
      provider: [],
      ledger: [payment('pi_1', 5000, '2026-12-05T10:00:00Z')],
      from,
      to,
    });
    expect(differences.map((d) => d.kind)).toEqual(['missing_at_provider']);
  });

  it('reports a different amount or currency', () => {
    const differences = compareProviderActivity({
      provider: [
        payment('pi_1', 5000, '2026-12-05T10:00:00Z'),
        { ...payment('pi_2', 5000, '2026-12-05T11:00:00Z'), currency: 'GBP' },
      ],
      ledger: [
        payment('pi_1', 4500, '2026-12-05T10:05:00Z'),
        payment('pi_2', 5000, '2026-12-05T11:00:00Z'),
      ],
      from,
      to,
    });
    expect(
      differences.map((d) => [d.kind, d.providerObjectId, d.ledgerAmountMinor]),
    ).toEqual([
      ['amount_mismatch', 'pi_1', 4500],
      ['amount_mismatch', 'pi_2', 5000],
    ]);
  });

  it('matches across midnight and ignores items outside the day', () => {
    const differences = compareProviderActivity({
      // Created just before midnight, recorded just after.
      provider: [
        payment('pi_1', 5000, '2026-12-05T23:58:00Z'),
        payment('pi_old', 100, '2026-12-04T12:00:00Z'),
      ],
      ledger: [
        payment('pi_1', 5000, '2026-12-06T00:01:00Z'),
        payment('pi_next', 100, '2026-12-06T12:00:00Z'),
      ],
      from,
      to,
    });
    expect(differences).toEqual([]);
  });

  it('keeps payments and refunds with the same id apart', () => {
    const differences = compareProviderActivity({
      provider: [payment('x_1', 100, '2026-12-05T10:00:00Z')],
      ledger: [{ ...payment('x_1', 100, '2026-12-05T10:00:00Z'), objectKind: 'refund' }],
      from,
      to,
    });
    expect(differences.map((d) => [d.kind, d.objectKind])).toEqual([
      ['missing_in_ledger', 'payment'],
      ['missing_at_provider', 'refund'],
    ]);
  });
});
