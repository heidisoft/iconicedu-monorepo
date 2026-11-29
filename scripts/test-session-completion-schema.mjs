import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// The CLI copies SQL tests into its database container without copying files
// referenced by psql's \ir. Expand the real repair migration before running it.
const source = path.resolve(
  'supabase/tests/session_completion_confirmation_schema.test.sql',
);
const sql = readFileSync(source, 'utf8').replace(/^\\ir (.+)$/gm, (_, include) =>
  readFileSync(path.resolve(path.dirname(source), include.trim()), 'utf8'),
);
const directory = mkdtempSync(path.join(tmpdir(), 'session-confirmation-schema-'));
try {
  const file = path.join(directory, 'confirmation.test.sql');
  writeFileSync(file, sql);
  const result = spawnSync('supabase', ['test', 'db', file], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
