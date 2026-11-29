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
  return {
    databaseUrl:
      (
        candidates.find((entry) => entry.mode === 'transaction') ??
        candidates.find((entry) => entry.mode === 'session')
      )?.value ?? '',
    // Never turn an arbitrary transaction/replica endpoint into a CI admin connection.
    adminUrl: candidates.find((entry) => entry.mode === 'session')?.value ?? '',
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
