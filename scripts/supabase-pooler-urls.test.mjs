import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectPoolerUrls } from './supabase-pooler-urls.mjs';
const entry = (type, mode, host = `${type.toLowerCase()}-${mode}.invalid`) => ({
  database_type: type,
  pool_mode: mode,
  db_port: 5432,
  connectionString: `postgresql://synthetic:synthetic@${host}:${mode === 'session' ? 5432 : 6543}/postgres`,
});
test('replicas preceding primary endpoints are never selected', () => {
  const primarySession = entry('PRIMARY', 'session');
  const primaryTransaction = entry('PRIMARY', 'transaction');
  assert.deepEqual(
    selectPoolerUrls([
      entry('READ_REPLICA', 'session'),
      entry('READ_REPLICA', 'transaction'),
      primarySession,
      primaryTransaction,
    ]),
    {
      databaseUrl: primaryTransaction.connectionString,
      adminUrl: primarySession.connectionString,
    },
  );
});
test('transaction mode remains authoritative even when db_port is 5432', () => {
  const transaction = entry('PRIMARY', 'transaction');
  assert.deepEqual(selectPoolerUrls([transaction]), {
    databaseUrl: transaction.connectionString,
    adminUrl: '',
  });
});
test('replica-only configs fail closed, including legacy pgbouncer fallback', () => {
  assert.deepEqual(
    selectPoolerUrls(
      [entry('READ_REPLICA', 'session')],
      entry('READ_REPLICA', 'transaction'),
    ),
    { databaseUrl: '', adminUrl: '' },
  );
});
test('legacy object and snake-case responses still select session and transaction URLs', () => {
  const session = {
    connection_string: 'postgresql://synthetic@session.invalid:5432/postgres',
  };
  const transaction = {
    connectionString: 'postgresql://synthetic@transaction.invalid:6543/postgres',
  };
  assert.deepEqual(selectPoolerUrls(session, transaction), {
    databaseUrl: transaction.connectionString,
    adminUrl: session.connection_string,
  });
});
test('explicit primary metadata takes precedence over unlabelled fallback endpoints', () => {
  const primary = entry('PRIMARY', 'session');
  assert.deepEqual(
    selectPoolerUrls([primary], {
      connectionString: 'postgresql://synthetic@unknown.invalid:6543/postgres',
    }),
    { databaseUrl: primary.connectionString, adminUrl: primary.connectionString },
  );
});
test('invalid configs and unknown endpoint types do not become admin connections', () => {
  for (const config of [
    null,
    {},
    [],
    { connectionString: 'not a url' },
    { connectionString: 'https://example.invalid' },
    entry('UNKNOWN', 'session'),
  ]) {
    assert.deepEqual(selectPoolerUrls(config), { databaseUrl: '', adminUrl: '' });
  }
});
