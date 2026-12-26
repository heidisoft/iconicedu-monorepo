import { BadRequestException } from '@nestjs/common';
import {
  archiveBlocker,
  billingSummary,
  FAMILY_NAME_MAX,
  parseFamilyName,
} from './admin-families.service';

type Answer = { data?: unknown; count?: number; error?: { message: string } | null };

/** A Supabase client whose queries answer by table, recording the filters used. */
function fakeDb(answers: Record<string, Answer>) {
  const calls: Array<{ table: string; filters: unknown[][] }> = [];
  const from = (table: string) => {
    const filters: unknown[][] = [];
    calls.push({ table, filters });
    const answer = { data: null, count: 0, error: null, ...answers[table] };
    const query: Record<string, unknown> = {
      then: (resolve: (value: Answer) => unknown) => resolve(answer),
    };
    for (const method of ['select', 'eq', 'neq', 'in', 'is', 'returns']) {
      query[method] = (...args: unknown[]) => {
        filters.push([method, ...args]);
        return query;
      };
    }
    return query;
  };
  return { db: { from } as never, calls };
}

describe('parseFamilyName', () => {
  it('trims and collapses spaces', () => {
    expect(parseFamilyName({ displayName: '  The   Reyes  family ' })).toBe(
      'The Reyes family',
    );
  });

  it.each([{}, { displayName: '   ' }, { displayName: 7 }, null, []])(
    'refuses a missing name: %p',
    (body) => {
      expect(() => parseFamilyName(body)).toThrow(BadRequestException);
    },
  );

  it('refuses a name over the limit', () => {
    expect(() =>
      parseFamilyName({ displayName: 'x'.repeat(FAMILY_NAME_MAX + 1) }),
    ).toThrow(BadRequestException);
    expect(parseFamilyName({ displayName: 'x'.repeat(FAMILY_NAME_MAX) })).toHaveLength(
      FAMILY_NAME_MAX,
    );
  });
});

describe('archiveBlocker', () => {
  it('blocks a family with active or paused classes', async () => {
    const { db, calls } = fakeDb({ tutoring_enrollments: { count: 1 } });
    expect(await archiveBlocker(db, 'org', 'family')).toMatch(/classes booked/);
    expect(calls[0].filters).toContainEqual(['in', 'status', ['active', 'paused']]);
    expect(calls[0].filters).toContainEqual(['eq', 'billing_family_id', 'family']);
  });

  it('blocks a family with an issued bill, but not a credit note', async () => {
    const { db, calls } = fakeDb({
      family_billing_accounts: { data: [{ id: 'account' }] },
      billing_documents: { count: 2 },
    });
    expect(await archiveBlocker(db, 'org', 'family')).toMatch(/isn’t paid/);
    const bills = calls.find((call) => call.table === 'billing_documents')!;
    expect(bills.filters).toContainEqual(['eq', 'status', 'issued']);
    expect(bills.filters).toContainEqual(['neq', 'kind', 'credit_note']);
    expect(bills.filters).toContainEqual(['in', 'billing_account_id', ['account']]);
  });

  it('lets a family with no classes and nothing owed be archived', async () => {
    const { db, calls } = fakeDb({ family_billing_accounts: { data: [] } });
    expect(await archiveBlocker(db, 'org', 'family')).toBeNull();
    expect(calls.map((call) => call.table)).toEqual([
      'tutoring_enrollments',
      'family_billing_accounts',
    ]);
  });
});

describe('billingSummary', () => {
  it('counts booked classes and unpaid bills, with the earliest due date', async () => {
    const { db, calls } = fakeDb({
      tutoring_enrollments: {
        data: [{ status: 'active' }, { status: 'active' }, { status: 'paused' }],
      },
      family_billing_accounts: { data: [{ id: 'usd' }, { id: 'gbp' }] },
      billing_documents: {
        data: [
          { due_date: '2027-02-01' },
          { due_date: null },
          { due_date: '2027-01-15' },
        ],
      },
    });
    expect(await billingSummary(db, 'org', 'family')).toEqual({
      activeClasses: 2,
      pausedClasses: 1,
      unpaidBills: 3,
      nextDueDate: '2027-01-15',
    });
    const bills = calls.find((call) => call.table === 'billing_documents')!;
    expect(bills.filters).toContainEqual(['eq', 'status', 'issued']);
    expect(bills.filters).toContainEqual(['neq', 'kind', 'credit_note']);
    expect(bills.filters).toContainEqual(['in', 'billing_account_id', ['usd', 'gbp']]);
  });

  it('reads no bills for a family with no billing account', async () => {
    const { db, calls } = fakeDb({ family_billing_accounts: { data: [] } });
    expect(await billingSummary(db, 'org', 'family')).toEqual({
      activeClasses: 0,
      pausedClasses: 0,
      unpaidBills: 0,
      nextDueDate: null,
    });
    expect(calls.map((call) => call.table)).not.toContain('billing_documents');
  });
});
