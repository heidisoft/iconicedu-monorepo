import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  configureCron,
  CRON_SQL,
  describePsqlFailure,
} from './configure-supabase-cron.mjs';
const database =
  'postgresql://synthetic:synthetic-secret@db.invalid:5432/postgres?target_session_attrs=any';
const api = 'https://project.invalid';
function harness(results) {
  const calls = [],
    waits = [],
    warnings = [];
  return {
    calls,
    waits,
    warnings,
    options: {
      execute: (...args) => {
        calls.push(args);
        return results[Math.min(calls.length - 1, results.length - 1)];
      },
      wait: async (ms) => {
        waits.push(ms);
      },
      warn: (message) => warnings.push(message),
      env: {},
    },
  };
}
const success = { status: 0, stderr: '' };
test('cron setup requires a writable connection and keeps credentials out of process arguments', async () => {
  const h = harness([success]);
  await configureCron(database, api, h.options);
  const [command, args, options] = h.calls[0];
  assert.equal(command, 'psql');
  assert.ok(args.includes('-X'));
  assert.ok(args.includes('ON_ERROR_STOP=1'));
  assert.ok(!args.join(' ').includes('synthetic-secret'));
  assert.equal(options.env.PGTARGETSESSIONATTRS, 'read-write');
  assert.equal(options.env.PGSSLMODE, 'require');
  assert.equal(options.env.PGCONNECT_TIMEOUT, '10');
  assert.equal(options.env.PGHOST, 'db.invalid');
  assert.equal(options.env.PGPORT, '5432');
  assert.equal(options.env.PGDATABASE, 'postgres');
  assert.equal(options.env.PGUSER, 'synthetic');
  assert.equal(options.env.PGPASSWORD, 'synthetic-secret');
  assert.equal(options.input, CRON_SQL);
  assert.match(CRON_SQL, /^begin read write;/);
  assert.ok(
    CRON_SQL.indexOf('pg_is_in_recovery()') <
      CRON_SQL.indexOf('configure_edge_function_cron'),
  );
  assert.match(CRON_SQL, /transaction_read_only/);
  assert.match(CRON_SQL, /configure_edge_function_cron\(:'api_url'\)/);
  assert.match(CRON_SQL, /commit;/);
});
for (const stderr of [
  'ERROR:  25006: cannot execute in a read-only transaction',
  'FATAL:  57P03: database system is starting up',
  'ERROR: cannot assign TransactionIds during recovery',
  'connection failed: session is read-only',
  'connection failed: server is in hot standby mode',
]) {
  test(`retries temporary recovery/read-only errors: ${stderr}`, async () => {
    const h = harness([{ status: 1, stderr }, success]);
    await configureCron(database, api, h.options);
    assert.equal(h.calls.length, 2);
    assert.deepEqual(h.waits, [5000]);
  });
}
test('persistent recovery fails after five attempts without logging connection secrets', async () => {
  const h = harness([
    {
      status: 1,
      stderr: `ERROR: cannot assign TransactionIds during recovery ${database}`,
    },
  ]);
  await assert.rejects(
    configureCron(database, api, h.options),
    /primary unavailable after 5 attempts/,
  );
  assert.equal(h.calls.length, 5);
  assert.equal(h.waits.length, 4);
  assert.ok(h.warnings.every((warning) => !warning.includes('synthetic-secret')));
});
for (const stderr of [
  'ERROR:  42501: permission denied',
  'ERROR:  42601: syntax error',
  'FATAL: password authentication failed',
]) {
  test(`does not retry permanent errors: ${stderr}`, async () => {
    const h = harness([{ status: 1, stderr: `${stderr} ${database}` }]);
    await assert.rejects(
      configureCron(database, api, h.options),
      (error) => !error.message.includes('synthetic-secret'),
    );
    assert.equal(h.calls.length, 1);
    assert.equal(h.waits.length, 0);
  });
}
test('invalid URLs fail before connecting', async () => {
  for (const [db, origin] of [
    [undefined, api],
    [database, 'http://project.invalid'],
    [database, 'https://project.invalid/path'],
    ['https://db.invalid', api],
    [database, 'https://user:secret@project.invalid'],
  ]) {
    const h = harness([success]);
    await assert.rejects(configureCron(db, origin, h.options));
    assert.equal(h.calls.length, 0);
  }
});
test('missing psql fails immediately with a safe diagnostic', async () => {
  const error = Object.assign(new Error('spawn psql ENOENT'), { code: 'ENOENT' });
  const h = harness([{ error, status: null, stderr: '' }]);
  await assert.rejects(
    configureCron(database, api, h.options),
    /cron setup failed: psql could not run \(ENOENT\)/,
  );
  assert.equal(h.calls.length, 1);
});

const pooler =
  'postgresql://postgres.prodref:pa%24%24word@aws-0-us-east-1.pooler.invalid:5432/postgres';
for (const [stderr, reason] of [
  [
    'psql: error: connection to server at "aws-0-us-east-1.pooler.invalid" (10.0.0.12), port 5432 failed: FATAL:  password authentication failed for user "postgres.prodref"',
    'password authentication failed',
  ],
  [
    'psql: error: connection to server at "aws-0-us-east-1.pooler.invalid" (10.0.0.12), port 5432 failed: FATAL:  Tenant or user not found',
    'pooler rejected the user (tenant or user not found)',
  ],
  [
    'psql: error: could not translate host name "db.prodref.supabase.co" to address: Name or service not known',
    'host name could not be resolved',
  ],
  [
    'psql: error: connection to server at "db.prodref.supabase.co" (2600:1f18::1), port 5432 failed: Network is unreachable',
    'network unreachable',
  ],
]) {
  test(`names a permanent connection failure without secrets: ${reason}`, async () => {
    const h = harness([{ status: 2, stderr }]);
    await assert.rejects(configureCron(pooler, api, h.options), (error) => {
      assert.equal(error.message, `Supabase cron setup failed: ${reason}`);
      for (const secret of ['pa$$word', 'prodref', 'pooler.invalid', '10.0.0.12']) {
        assert.ok(!error.message.includes(secret));
      }
      return true;
    });
    assert.equal(h.calls.length, 1);
  });
}

test('retries connection timeouts and names them when they persist', async () => {
  const h = harness([
    {
      status: 2,
      stderr:
        'psql: error: connection to server at "aws-0-us-east-1.pooler.invalid" (10.0.0.12), port 5432 failed: timeout expired',
    },
  ]);
  await assert.rejects(
    configureCron(pooler, api, h.options),
    /cron setup failed: connection timed out after 5 attempts/,
  );
  assert.equal(h.calls.length, 5);
  assert.ok(h.warnings[0].includes('connection timed out'));
});

test('unknown errors keep a redacted first error line', () => {
  const reason = describePsqlFailure(
    'psql: error: connection to server at "aws-0.pooler.invalid" (10.0.0.12), port 5432 failed: FATAL:  something odd for postgres.prodref at postgresql://u:p@h/db',
    ['prodref'],
  );
  assert.equal(
    reason,
    'error: connection to server at "…" ([address]), port 5432 failed: FATAL:  something odd for postgres.[redacted] at [url]',
  );
});

test('SQL errors keep their SQLSTATE and a redacted message', async () => {
  const h = harness([
    {
      status: 3,
      stderr:
        "psql:<stdin>:9: ERROR:  42883: function public.configure_edge_function_cron(unknown) does not exist\nLINE 1: select public.configure_edge_function_cron('https://x.invalid')",
    },
  ]);
  await assert.rejects(configureCron(database, api, h.options), (error) => {
    assert.match(error.message, /^Supabase cron setup failed \(SQLSTATE 42883\): /);
    assert.match(error.message, /does not exist/);
    assert.ok(!error.message.includes('x.invalid'));
    return true;
  });
});

test('decodes branch credentials and overrides inherited read-only connection settings', async () => {
  const h = harness([success]);
  await configureCron(
    'postgresql://postgres.branch:p%40ss%3Aword@pooler.invalid:5432/postgres',
    api,
    {
      ...h.options,
      env: {
        PGSSLMODE: 'disable',
        PGTARGETSESSIONATTRS: 'any',
        PGHOSTADDR: 'wrong-host',
      },
    },
  );
  const env = h.calls[0][2].env;
  assert.equal(env.PGUSER, 'postgres.branch');
  assert.equal(env.PGPASSWORD, 'p@ss:word');
  assert.equal(env.PGHOSTADDR, undefined);
  assert.equal(env.PGTARGETSESSIONATTRS, 'read-write');
  assert.equal(env.PGSSLMODE, 'require');
});
