import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Runs the pgTAP tests against the local Supabase database. The CLI mounts only the
// tests into its container, so a migration a test includes with psql's \ir is
// missing there. This runs copies with every include expanded.
//
//   pnpm test:db                                    every file in supabase/tests
//   pnpm test:db supabase/tests/<name>.test.sql     only those files
const root = path.resolve('supabase/tests');
const files = process.argv.slice(2).length
  ? process.argv.slice(2).map((file) => path.resolve(file))
  : readdirSync(root)
      .filter((name) => name.endsWith('.test.sql'))
      .sort()
      .map((name) => path.join(root, name));

const directory = mkdtempSync(path.join(tmpdir(), 'supabase-tests-'));
try {
  const copies = files.map((source) => {
    const sql = readFileSync(source, 'utf8').replace(/^\\ir (.+)$/gm, (_, include) =>
      readFileSync(path.resolve(path.dirname(source), include.trim()), 'utf8'),
    );
    const copy = path.join(directory, path.basename(source));
    writeFileSync(copy, sql);
    return copy;
  });
  const result = spawnSync('supabase', ['test', 'db', '--local', ...copies], {
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
