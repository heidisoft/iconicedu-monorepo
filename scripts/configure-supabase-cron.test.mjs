import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configureCron, CRON_SQL } from './configure-supabase-cron.mjs';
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
  const h = harness([{ error: new Error('spawn error'), status: null, stderr: '' }]);
  await assert.rejects(configureCron(database, api, h.options), /cron setup failed/);
  assert.equal(h.calls.length, 1);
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
