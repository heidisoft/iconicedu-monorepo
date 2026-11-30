import { pathToFileURL } from 'node:url';

/** Prefer primary endpoints; legacy responses without database_type are probed at use. */
export function selectPoolerUrls(pooler, pgbouncer = {}) {
  const entries = [
    ...(Array.isArray(pooler) ? pooler : [pooler]),
    ...(Array.isArray(pgbouncer) ? pgbouncer : [pgbouncer]),
  ]
    .filter(
      (entry) => entry && (!entry.database_type || entry.database_type === 'PRIMARY'),
    )
    .flatMap((entry) => {
      const value = entry.connectionString ?? entry.connection_string;
      if (typeof value !== 'string' || !value) return [];
      let url;
      try {
        url = new URL(value);
      } catch {
        return [];
      }
      if (!['postgres:', 'postgresql:'].includes(url.protocol)) return [];
      // pool_mode is authoritative; db_port can refer to the upstream port.
      const mode =
        entry.pool_mode ??
        (url.port === '6543'
          ? 'transaction'
          : !url.port || url.port === '5432'
            ? 'session'
            : null);
      return [{ value, mode, primary: entry.database_type === 'PRIMARY' }];
    })
    .sort((a, b) => Number(b.primary) - Number(a.primary));
  const primary = entries.filter((entry) => entry.primary);
  const candidates = primary.length ? primary : entries;
  // Supavisor advertises transaction mode on 6543; its IPv4-compatible
  // session endpoint uses the same host/credentials on 5432. Do not apply this
  // convention to dedicated PgBouncer, custom hosts, or filtered-out replicas.
  // https://supabase.com/docs/guides/database/connecting-to-postgres
  const sharedTransaction = candidates.find((entry) => {
    const url = new URL(entry.value);
    return (
      entry.mode === 'transaction' &&
      url.port === '6543' &&
      /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname)
    );
  });
  let adminUrl = candidates.find((entry) => entry.mode === 'session')?.value ?? '';
  if (!adminUrl && sharedTransaction) {
    const session = new URL(sharedTransaction.value);
    session.port = '5432';
    adminUrl = session.toString();
  }
  return {
    databaseUrl:
      (
        candidates.find((entry) => entry.mode === 'transaction') ??
        candidates.find((entry) => entry.mode === 'session')
      )?.value ?? '',
    adminUrl,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(
      JSON.stringify(
        selectPoolerUrls(
          JSON.parse(process.env.POOLER_CONFIG ?? '{}'),
          JSON.parse(process.env.PGBOUNCER_CONFIG ?? '{}'),
        ),
      ),
    );
  } catch {
    console.error('Unable to select Supabase primary pooler connections');
    process.exitCode = 1;
  }
}
