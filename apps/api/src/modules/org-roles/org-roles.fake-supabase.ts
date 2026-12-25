/**
 * A small in-memory stand-in for the Supabase service client, for the org roles and
 * admin channel specs.
 * It supports the query shapes org-access.ts and OrgRolesService use: eq/is/in
 * filters, maybeSingle/single/returns, head counts, insert (one row or many),
 * update/upsert (one or many)/delete.
 * Filters on embedded columns (`accounts.status`) are ignored.
 */
type Row = Record<string, unknown>;
type Filter = ['eq' | 'is' | 'in', string, unknown];

export type FakeTables = Record<string, Row[]>;

export function createFakeSupabase(tables: FakeTables) {
  const from = (table: string) => {
    const filters: Filter[] = [];
    let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let payload: Row = {};
    let inserts: Row[] = [];
    let onConflict: string[] = [];
    const rows = () => (tables[table] ??= []);
    const matches = (row: Row) =>
      filters.every(([kind, key, value]) => {
        if (key.includes('.')) return true;
        const actual = row[key];
        if (kind === 'in') return (value as unknown[]).includes(actual);
        if (kind === 'is') return value === null ? actual == null : actual === value;
        return actual === value;
      });

    const run = (): {
      data: Row[];
      error: { code?: string; message: string } | null;
      count?: number;
    } => {
      if (op === 'select') {
        // Copies, as a database gives: a later write must not change what was read.
        const data = rows()
          .filter(matches)
          .map((row) => ({ ...row }));
        return { data, error: null, count: data.length };
      }
      if (op === 'insert') {
        if (
          table === 'org_custom_roles' &&
          rows().some(
            (row) =>
              row.org_id === payload.org_id &&
              String(row.name).toLowerCase() === String(payload.name).toLowerCase(),
          )
        ) {
          return { data: [], error: { code: '23505', message: 'duplicate' } };
        }
        const inserted = inserts.map((value) => ({
          id: `${table}-${rows().length + 1}`,
          updated_at: '2026-12-09T00:00:00.000Z',
          ...value,
        }));
        inserted.forEach((row) => rows().push(row));
        return { data: inserted, error: null };
      }
      if (op === 'update') {
        const hit = rows().filter(matches);
        hit.forEach((row) => Object.assign(row, payload));
        return { data: hit, error: null };
      }
      if (op === 'upsert') {
        const data = inserts.map((value) => {
          const existing = rows().find((row) =>
            onConflict.every((key) => row[key] === value[key]),
          );
          if (existing) return Object.assign(existing, value);
          const added = { ...value };
          rows().push(added);
          return added;
        });
        return { data, error: null };
      }
      const hit = rows().filter(matches);
      tables[table] = rows().filter((row) => !hit.includes(row));
      return { data: hit, error: null };
    };

    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => (filters.push(['eq', key, value]), query),
      is: (key: string, value: unknown) => (filters.push(['is', key, value]), query),
      in: (key: string, value: unknown[]) => (filters.push(['in', key, value]), query),
      order: () => query,
      limit: () => query,
      insert: (value: Row | Row[]) => {
        op = 'insert';
        inserts = Array.isArray(value) ? value : [value];
        payload = inserts[0] ?? {};
        return query;
      },
      update: (value: Row) => ((op = 'update'), (payload = value), query),
      upsert: (value: Row | Row[], options?: { onConflict?: string }) => {
        op = 'upsert';
        inserts = Array.isArray(value) ? value : [value];
        onConflict = (options?.onConflict ?? '').split(',');
        return query;
      },
      delete: () => ((op = 'delete'), query),
      maybeSingle: async () => {
        const result = run();
        return { data: result.data[0] ?? null, error: result.error };
      },
      single: async () => {
        const result = run();
        return { data: result.data[0] ?? null, error: result.error };
      },
      returns: async () => run(),
      then: (
        resolve: (value: ReturnType<typeof run>) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  };
  // No staff teams in these tests.
  const rpc = async () => ({ data: [], error: null });
  return { from, rpc };
}
