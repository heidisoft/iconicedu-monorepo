import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMMUNITY_RULES_VERSION } from '@iconicedu/shared-types';

const MIGRATIONS = join(__dirname, '../../../../../supabase/migrations');

/** What public.community_rules_version() returns after the newest migration that sets it. */
function databaseVersion(): number {
  const files = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .reverse();
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
    const body = sql.match(
      /create or replace function public\.community_rules_version\(\)[\s\S]*?select (\d+)/i,
    );
    if (body) return Number(body[1]);
  }
  throw new Error('No migration sets the community rules version');
}

it('people agree to the same version of the community rules the database asks for', () => {
  // If this fails after changing COMMUNITY_RULES, add a migration that raises both.
  expect(databaseVersion()).toBe(COMMUNITY_RULES_VERSION);
});
