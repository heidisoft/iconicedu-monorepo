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

// libpq connection failures carry no SQLSTATE, so name the common causes.
const CONNECTION_FAILURES = [
  [/password authentication failed/i, 'password authentication failed'],
  [/tenant or user not found/i, 'pooler rejected the user (tenant or user not found)'],
  [/timeout expired|timed out/i, 'connection timed out'],
  [
    /could not translate host name|name or service not known|nodename nor servname|temporary failure in name resolution/i,
    'host name could not be resolved',
  ],
  [/connection refused/i, 'connection refused'],
  [
    /network is unreachable|no route to host|cannot assign requested address/i,
    'network unreachable',
  ],
  [
    /too many (?:clients|connections)|remaining connection slots|max ?clients|maxclientsinsessionmode/i,
    'connection limit reached',
  ],
  [/no pg_hba\.conf entry/i, 'connection not allowed by pg_hba.conf'],
  [
    /server closed the connection unexpectedly|connection reset/i,
    'server closed the connection',
  ],
  [/ssl/i, 'SSL negotiation failed'],
  [/database ".*" does not exist/i, 'database does not exist'],
  [/role ".*" does not exist/i, 'database user does not exist'],
];

const TRANSIENT_CONNECTION_FAILURES = new Set([
  'connection timed out',
  'server closed the connection',
  'connection limit reached',
]);

/**
 * A short reason for a failed psql run that is safe to print in CI: a known
 * connection cause, or the first error line with quoted values, URLs,
 * addresses and every connection secret removed.
 */
export function describePsqlFailure(stderr, secrets = []) {
  const text = String(stderr ?? '');
  for (const [pattern, reason] of CONNECTION_FAILURES) {
    if (pattern.test(text)) return reason;
  }
  const line =
    text
      .split('\n')
      .map((value) => value.trim())
      .find((value) => /(?:ERROR|FATAL|error|failed):/.test(value)) ?? '';
  let safe = line
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/'[^']*'/g, "'…'")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '[address]')
    .replace(/\[?[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\]?/gi, '[address]');
  for (const secret of secrets) {
    if (secret && String(secret).length >= 3)
      safe = safe.split(String(secret)).join('[redacted]');
  }
  return safe.replace(/^psql:\s*/, '').slice(0, 200) || null;
}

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
    if (result.error) {
      const code = /** @type {{ code?: string }} */ (result.error).code;
      throw new Error(
        `Supabase cron setup failed: psql could not run${code ? ` (${code})` : ''}`,
      );
    }
    const message = result.stderr ?? '';
    const state = message.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1];
    const reason = describePsqlFailure(message, [
      database.password,
      decodeURIComponent(database.password),
      database.username,
      decodeURIComponent(database.username),
      database.hostname,
    ]);
    const temporary =
      TRANSIENT_CONNECTION_FAILURES.has(reason ?? '') ||
      ['25006', '57P03'].includes(state) ||
      (state === '0A000' && /during recovery/.test(message)) ||
      /session is read-only|server is in hot standby mode|database system is (?:starting up|in recovery mode)|cannot assign TransactionIds during recovery/i.test(
        message,
      );
    if (!temporary || attempt === 5) {
      // Never echo raw libpq output: describePsqlFailure redacts it.
      throw new Error(
        `Supabase cron setup failed${state ? ` (SQLSTATE ${state})` : ''}${temporary ? `: ${TRANSIENT_CONNECTION_FAILURES.has(reason ?? '') ? reason : 'writable primary unavailable'} after 5 attempts` : reason ? `: ${reason}` : ''}`,
      );
    }
    warn(
      `${TRANSIENT_CONNECTION_FAILURES.has(reason ?? '') ? `Supabase connection failed (${reason})` : 'Writable Supabase primary unavailable'}; retrying cron setup (${attempt}/5)`,
    );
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
