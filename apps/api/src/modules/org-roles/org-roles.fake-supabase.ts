/**
 * A small in-memory stand-in for the Supabase service client, for the org roles specs.
 * It supports the query shapes org-access.ts and OrgRolesService use: eq/is/in
 * filters, maybeSingle/single/returns, head counts, insert (one row or many),
 * update/upsert/delete.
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
        const data = rows().filter(matches);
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
        const existing = rows().find((row) =>
          onConflict.every((key) => row[key] === payload[key]),
        );
        if (existing) Object.assign(existing, payload);
        else rows().push({ ...payload });
        return { data: [existing ?? payload], error: null };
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
      upsert: (value: Row, options?: { onConflict?: string }) => {
        op = 'upsert';
        payload = value;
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
  return { from };
}
