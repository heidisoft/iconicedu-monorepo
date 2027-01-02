/**
 * A small in-memory stand-in for the Supabase query builder, for tests that
 * check what ends up in the tables rather than which calls were made. It
 * supports the filters and writes the live-session code uses; anything else
 * throws, so a test never passes on a query the fake ignored.
 *
 * Framework-free on purpose: the same file runs under vitest and jest.
 */
type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;
type Result = { data: unknown; error: { message: string; code?: string } | null };

/** Every builder method returns the builder; awaiting it runs the query. */
export type FakeQuery = {
  [method: string]: (...args: unknown[]) => FakeQuery;
} & PromiseLike<Result>;

export type FakeSupabase = {
  tables: Record<string, Row[]>;
  from: (table: string) => FakeQuery;
  /** Make the next write to `table` fail with this error. */
  failNextWrite: (table: string, error: { message: string; code?: string }) => void;
};

let nextId = 1;

export function createFakeSupabase(seed: Record<string, Row[]> = {}): FakeSupabase {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) {
    tables[name] = rows.map((row) => ({ ...row }));
  }
  const failures = new Map<string, { message: string; code?: string }>();
  const rowsOf = (table: string) => (tables[table] ??= []);

  function builder(table: string) {
    const filters: Filter[] = [];
    let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let values: Row | Row[] | null = null;
    let conflict: string[] = [];
    let limit: number | null = null;
    let offset = 0;
    const orders: Array<{ key: string; ascending: boolean }> = [];
    let returning = false;
    let mode: 'many' | 'single' | 'maybeSingle' = 'many';

    const run = (): Result => {
      if (op !== 'select') {
        const failure = failures.get(table);
        if (failure) {
          failures.delete(table);
          return { data: null, error: failure };
        }
      }
      const rows = rowsOf(table);
      const matches = () => rows.filter((row) => filters.every((f) => f(row)));
      let touched: Row[] = [];
      if (op === 'select') {
        touched = matches();
      } else if (op === 'insert') {
        const list = Array.isArray(values) ? values : [values as Row];
        touched = list.map((row) => ({ id: `fake-${nextId++}`, ...row }));
        rows.push(...touched);
      } else if (op === 'update') {
        touched = matches();
        touched.forEach((row) => Object.assign(row, values));
      } else if (op === 'upsert') {
        const list = Array.isArray(values) ? values : [values as Row];
        touched = list.map((incoming) => {
          const existing = conflict.length
            ? rows.find((row) => conflict.every((key) => row[key] === incoming[key]))
            : undefined;
          if (existing) return Object.assign(existing, incoming);
          const created = { id: `fake-${nextId++}`, ...incoming };
          rows.push(created);
          return created;
        });
      } else {
        touched = matches();
        tables[table] = rows.filter((row) => !touched.includes(row));
      }
      if (orders.length) {
        touched = [...touched].sort((a, b) => {
          for (const { key, ascending } of orders) {
            const left = a[key] as string | number | null | undefined;
            const right = b[key] as string | number | null | undefined;
            if (left === right) continue;
            if (left == null) return 1;
            if (right == null) return -1;
            return (left < right ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        });
      }
      if (offset || limit !== null)
        touched = touched.slice(offset, limit === null ? undefined : offset + limit);
      const data =
        op === 'select' || returning ? touched.map((row) => ({ ...row })) : null;
      if (mode === 'many') return { data, error: null };
      const first = (data as Row[] | null)?.[0] ?? null;
      if (mode === 'single' && !first) {
        return { data: null, error: { message: 'No rows found', code: 'PGRST116' } };
      }
      return { data: first, error: null };
    };

    const query: Record<string, unknown> = {
      select: () => {
        if (op === 'select') op = 'select';
        else returning = true;
        return query;
      },
      insert: (next: Row | Row[]) => ((op = 'insert'), (values = next), query),
      update: (next: Row) => ((op = 'update'), (values = next), query),
      upsert: (next: Row | Row[], options?: { onConflict?: string }) => {
        op = 'upsert';
        values = next;
        conflict = (options?.onConflict ?? '')
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean);
        return query;
      },
      delete: () => ((op = 'delete'), query),
      eq: (key: string, value: unknown) => (
        filters.push((row) => row[key] === value),
        query
      ),
      ilike: (key: string, pattern: string) => {
        const re = new RegExp(
          `^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`,
          'i',
        );
        filters.push(
          (row) => typeof row[key] === 'string' && re.test(row[key] as string),
        );
        return query;
      },
      neq: (key: string, value: unknown) => (
        filters.push((row) => row[key] !== value),
        query
      ),
      is: (key: string, value: unknown) => (
        filters.push((row) => (row[key] ?? null) === value),
        query
      ),
      match: (subset: Row) => (
        filters.push((row) => Object.entries(subset).every(([k, v]) => row[k] === v)),
        query
      ),
      // Only `not(key, 'is', null)`, the form this codebase uses.
      not: (key: string, operator: string, value: unknown) => {
        if (operator !== 'is' || value !== null) {
          throw new Error(`fake-supabase: not(${key}, ${operator}) is not supported`);
        }
        filters.push((row) => (row[key] ?? null) !== null);
        return query;
      },
      // Only `a.eq.x,b.eq.y` (any of the equalities).
      or: (expression: string) => {
        const terms = expression.split(',').map((term) => {
          const [key, operator, ...rest] = term.split('.');
          if (operator !== 'eq') {
            throw new Error(`fake-supabase: or(${term}) is not supported`);
          }
          return { key: key!, value: rest.join('.') };
        });
        filters.push((row) => terms.some(({ key, value }) => String(row[key]) === value));
        return query;
      },
      in: (key: string, list: unknown[]) => (
        filters.push((row) => list.includes(row[key])),
        query
      ),
      contains: (key: string, subset: Row) => (
        filters.push((row) => {
          const value = row[key] as Row | null | undefined;
          return (
            !!value &&
            Object.entries(subset).every(
              ([k, v]) => JSON.stringify(value[k]) === JSON.stringify(v),
            )
          );
        }),
        query
      ),
      order: (key: string, options?: { ascending?: boolean }) => (
        orders.push({ key, ascending: options?.ascending ?? true }),
        query
      ),
      limit: (count: number) => ((limit = count), query),
      range: (from: number, to: number) => (
        (offset = from),
        (limit = to - from + 1),
        query
      ),
      returns: () => query,
      single: () => ((mode = 'single'), query),
      maybeSingle: () => ((mode = 'maybeSingle'), query),
      then: (
        resolve: (value: Result) => unknown,
        reject?: (error: unknown) => unknown,
      ) => {
        try {
          return Promise.resolve(run()).then(resolve, reject);
        } catch (error) {
          return reject ? reject(error) : Promise.reject(error);
        }
      },
    };
    return new Proxy(query, {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        throw new Error(`fake-supabase: ${table}.${prop}() is not supported`);
      },
    });
  }

  return {
    tables,
    from: (table: string) => builder(table) as unknown as FakeQuery,
    failNextWrite: (table, error) => failures.set(table, error),
  };
}
