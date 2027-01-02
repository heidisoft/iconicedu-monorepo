import { AssessmentSessionsService } from './assessment-sessions.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

// ADR-040 §8: every add-on on, unless a test switches one off.
jest.mock('@iconicedu/api/lib/org/add-ons', () =>
  jest.requireActual('../../../test/add-ons-mock').addOnsModule(),
);
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const calls: Array<{ table: string; filters: Record<string, unknown> }> = [];

function query(table: string) {
  const filters: Record<string, unknown> = {};
  const run = async () => {
    calls.push({ table, filters: { ...filters } });
    const rows = (tables[table] ?? []).filter((row) =>
      Object.entries(filters).every(([k, v]) =>
        Array.isArray(v) ? v.includes(row[k]) : v === undefined || row[k] === v,
      ),
    );
    return { data: rows, error: null };
  };
  const api = {
    select: () => api,
    eq: (k: string, v: unknown) => ((filters[k] = v), api),
    in: (k: string, v: unknown[]) => ((filters[k] = v), api),
    is: (k: string, v: unknown) => ((filters[k] = v ?? undefined), api),
    order: () => run(),
    then: (resolve: (value: unknown) => void, reject: (e: unknown) => void) =>
      run().then(resolve, reject),
  };
  return api;
}

const service = new AssessmentSessionsService({} as never, {} as never, {} as never);

beforeEach(() => {
  calls.length = 0;
  tables = {
    accounts: [{ id: 'acc-1', auth_user_id: 'auth-1' }],
    profiles: [
      { id: 'prof-1', account_id: 'acc-1' },
      { id: 'prof-other', account_id: 'acc-2' },
    ],
    assessment_sessions: [
      {
        id: 'sess-1',
        delivery_id: 'del-1',
        profile_id: 'prof-1',
        status: 'submitted',
        assessment_results: [{ percentage: 80, passed: true }],
      },
      { id: 'sess-other', delivery_id: 'del-1', profile_id: 'prof-other', status: 'x' },
    ],
  };
  jest.mocked(createSupabaseServiceClient).mockReturnValue({
    from: (table: string) => query(table),
  } as unknown as ReturnType<typeof createSupabaseServiceClient>);
});

it('lists sessions for the profiles of the caller’s account, matched by auth user id', async () => {
  const sessions = await service.getMySessions('auth-1');
  expect(calls[0]).toEqual({
    table: 'accounts',
    filters: { auth_user_id: 'auth-1', deleted_at: undefined },
  });
  expect(sessions.map((s) => s.id)).toEqual(['sess-1']);
  expect(sessions[0]).toMatchObject({ percentage: 80, passed: true });
});

it('returns nothing for a user without an account', async () => {
  await expect(service.getMySessions('auth-unknown')).resolves.toEqual([]);
  expect(calls.map((c) => c.table)).toEqual(['accounts']);
});
