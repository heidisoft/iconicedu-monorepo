import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILTIN_ROLE_PERMISSIONS,
  DATABASE_CHECKED_PERMISSION_KEYS,
} from '@iconicedu/shared-types';

const MIGRATIONS = join(__dirname, '../../../../../supabase/migrations');
const BEGIN = '-- builtin-role-defaults:begin';
const END = '-- builtin-role-defaults:end';

/**
 * The built-in defaults public.has_org_permission uses, as the newest migration that
 * sets them leaves them. A migration that changes them restates the whole block
 * between the markers.
 */
function databaseDefaults(): { file: string; rows: string[] } {
  const files = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const file of files.reverse()) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
    const start = sql.indexOf(BEGIN);
    if (start === -1) continue;
    const block = sql.slice(start, sql.indexOf(END, start));
    const insert = block.slice(block.indexOf('insert into'));
    const rows = [...insert.matchAll(/\('([a-z]+)',\s*'([a-z.]+)'\)/g)].map(
      ([, role, permission]) => `${role} ${permission}`,
    );
    return { file, rows: rows.sort() };
  }
  throw new Error('No migration sets the built-in role defaults');
}

describe('database permission defaults', () => {
  it('match BUILTIN_ROLE_PERMISSIONS for every permission the database checks', () => {
    const expected = (['owner', 'admin', 'staff'] as const)
      .flatMap((role) =>
        DATABASE_CHECKED_PERMISSION_KEYS.filter((key) =>
          BUILTIN_ROLE_PERMISSIONS[role].includes(key),
        ).map((key) => `${role} ${key}`),
      )
      .sort();
    const { file, rows } = databaseDefaults();
    // If this fails, add a migration that restates builtin_role_default_permissions.
    expect({ file, rows }).toEqual({ file, rows: expected });
  });

  it('give tutors, parents and students nothing the database checks', () => {
    for (const role of ['educator', 'guardian', 'child'] as const) {
      expect(
        DATABASE_CHECKED_PERMISSION_KEYS.filter((key) =>
          BUILTIN_ROLE_PERMISSIONS[role].includes(key),
        ),
      ).toEqual([]);
    }
  });
});
