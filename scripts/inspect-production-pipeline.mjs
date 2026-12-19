import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const TABLES = new Set([
  'public.activity_events',
  'public.activity_feed_items',
  'public.event_pipeline_jobs',
  'public.event_pipeline_logs',
]);

const COMMANDS = [
  'db-stats',
  'outliers',
  'long-running-queries',
  'blocking',
  'vacuum-stats',
  'table-stats',
  'traffic-profile',
];

const TABLE_FIELDS = {
  'vacuum-stats': [
    'name',
    'last_vacuum',
    'last_autovacuum',
    'last_analyze',
    'last_autoanalyze',
    'rowcount',
    'dead_rowcount',
    'autovacuum_threshold',
    'expect_autovacuum',
    'autoanalyze_threshold',
    'expect_autoanalyze',
  ],
  'table-stats': [
    'name',
    'table_size',
    'index_size',
    'total_size',
    'estimated_row_count',
    'seq_scans',
  ],
  'traffic-profile': [
    'schemaname',
    'table_name',
    'blocks_read',
    'write_tuples',
    'blocks_write',
    'activity_ratio',
  ],
};

function parseJsonOutput(output, command) {
  const lines = output.trim().split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(lines[index]);
    } catch {
      // Supabase CLI status lines can surround the final JSON response.
    }
  }
  throw new Error(`Supabase diagnostic ${command} did not return JSON`);
}

export function redactDiagnostic(command, response) {
  const rows = Array.isArray(response?.rows) ? response.rows : [];
  if (command === 'outliers') {
    return {
      statementCount: rows.length,
      totalCalls: rows.reduce((sum, row) => {
        const calls = Number(String(row.ncalls ?? '0').replaceAll(',', ''));
        return sum + (Number.isFinite(calls) ? calls : 0);
      }, 0),
    };
  }
  if (command === 'long-running-queries' || command === 'blocking') {
    return { count: rows.length };
  }
  if (command === 'db-stats') {
    return rows.map(
      ({
        name,
        database_size,
        total_index_size,
        total_table_size,
        time_since_stats_reset,
        index_hit_rate,
        table_hit_rate,
        wal_size,
      }) => ({
        name,
        database_size,
        total_index_size,
        total_table_size,
        time_since_stats_reset,
        index_hit_rate,
        table_hit_rate,
        wal_size,
      }),
    );
  }
  return rows
    .filter((row) =>
      TABLES.has(String(row.name ?? `${row.schemaname}.${row.table_name}`)),
    )
    .map((row) =>
      Object.fromEntries(TABLE_FIELDS[command].map((field) => [field, row[field]])),
    );
}

export function buildReport(
  run = (command) => {
    let output;
    try {
      output = execFileSync(
        'supabase',
        ['inspect', 'db', command, '--linked', '--output-format', 'json'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch {
      throw new Error(`Supabase diagnostic ${command} failed`);
    }
    return parseJsonOutput(output, command);
  },
) {
  return Object.fromEntries(
    COMMANDS.map((command) => [command, redactDiagnostic(command, run(command))]),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(`${JSON.stringify(buildReport(), null, 2)}\n`);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Production inspection failed',
    );
    process.exitCode = 1;
  }
}
