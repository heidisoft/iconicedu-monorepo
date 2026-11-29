import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const CRON_SQL = `begin read write;
do $guard$
begin
  if pg_is_in_recovery() or current_setting('transaction_read_only')::boolean then
    raise exception using errcode = '25006', message = 'Cron setup requires a writable primary';
  end if;
end;
$guard$;
select public.configure_edge_function_cron(:'api_url');
commit;
`;

export async function configureCron(
  databaseUrl,
  apiUrl,
  { execute = spawnSync, wait = delay, warn = console.warn, env = process.env } = {},
) {
  let database;
  let api;
  try {
    database = new URL(databaseUrl);
    api = new URL(apiUrl);
  } catch {
    throw new Error('Valid database and Supabase API URLs are required for cron setup');
  }
  if (
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    api.protocol !== 'https:' ||
    api.username ||
    api.password ||
    api.search ||
    api.hash ||
    api.pathname !== '/'
  ) {
    throw new Error(
      'Cron setup requires a Postgres connection and HTTPS Supabase API origin',
    );
  }
  // Supply credentials through libpq's environment, never process arguments.
  // PGDATABASE is a database name here, not a connection URI.
  let connectionEnv;
  try {
    connectionEnv = {
      ...env,
      PGHOST: database.hostname.replace(/^\[|\]$/g, ''),
      PGHOSTADDR: undefined,
      PGSERVICE: undefined,
      PGSERVICEFILE: undefined,
      PGPORT: database.port || '5432',
      PGDATABASE: decodeURIComponent(database.pathname.slice(1)) || 'postgres',
      PGUSER: decodeURIComponent(database.username) || 'postgres',
      PGPASSWORD: decodeURIComponent(database.password),
      PGSSLMODE: 'require',
      PGTARGETSESSIONATTRS: 'read-write',
      PGCONNECT_TIMEOUT: '10',
    };
  } catch {
    throw new Error('Invalid database connection encoding for cron setup');
  }
  for (let attempt = 1; attempt <= 5; attempt++) {
    const result = execute(
      'psql',
      [
        '-X',
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'VERBOSITY=verbose',
        '-v',
        `api_url=${api.origin}`,
        '-f',
        '-',
      ],
      {
        env: connectionEnv,
        input: CRON_SQL,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      },
    );
    if (!result.error && result.status === 0) return;
    const message = result.stderr ?? '';
    const state = message.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1];
    const temporary =
      !result.error &&
      (['25006', '57P03'].includes(state) ||
        (state === '0A000' && /during recovery/.test(message)) ||
        /session is read-only|server is in hot standby mode|database system is (?:starting up|in recovery mode)|cannot assign TransactionIds during recovery/i.test(
          message,
        ));
    if (!temporary || attempt === 5) {
      // Never echo raw libpq output: it can contain credentials/connection URLs.
      throw new Error(
        `Supabase cron setup failed${state ? ` (SQLSTATE ${state})` : ''}${temporary ? ': writable primary unavailable after 5 attempts' : ''}`,
      );
    }
    warn(`Writable Supabase primary unavailable; retrying cron setup (${attempt}/5)`);
    await wait(5000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await configureCron(process.env.ADMIN_DATABASE_URL, process.argv[2]);
    console.log('Supabase cron configuration committed on a writable primary');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
