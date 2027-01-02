import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  DYNAMIC_TABLE,
  collectTableAccesses,
  evaluate,
  findTableAccesses,
} from './check-frontend-table-access.mjs';

test('finds single-line, multi-line, template, and dynamic table reads', () => {
  const accesses = findTableAccesses(
    'apps/web/lib/example.ts',
    `
      await supabase.from('profiles').select('*');
      await supabase
        .from(
          'class_schedules',
        )
        .select('*');
      await client.from(\`orgs\`).select('*');
      await supabase.from(tableName).select('*');
    `,
  );

  assert.deepEqual(
    accesses.map(({ table }) => table),
    ['profiles', 'class_schedules', 'orgs', DYNAMIC_TABLE],
  );
});

test('ignores Array.from, Buffer.from, Storage buckets, and comments', () => {
  const accesses = findTableAccesses(
    'apps/web/lib/example.ts',
    `
      Array.from(new Set(ids));
      Array.from('abc');
      Buffer.from('payload');
      await supabase.storage.from('message-files').upload(path, file);
      const storage = supabase.storage;
      await storage.from('avatars').remove([path]);
      // supabase.from('profiles')
    `,
  );

  assert.deepEqual(accesses, []);
});

test('rejects every direct table read in web and mobile', () => {
  const violations = evaluate({
    'apps/web/lib/new-feature.ts': { profiles: [3], orgs: [9] },
    'apps/mobile/src/lib/api/new.ts': { [DYNAMIC_TABLE]: [12] },
  });

  assert.equal(violations.length, 3);
  assert.match(
    violations[0],
    /apps\/web\/lib\/new-feature\.ts:3 reads "profiles" directly/,
  );
  assert.ok(violations.every((violation) => violation.includes('apps/api')));
});

test('regression: the pre-migration apps/web schedule reads would be rejected', () => {
  // The exact shape of the deleted apps/web/lib/schedules/queries/class-schedule.query.ts.
  const legacy = `
    export async function getClassSchedulesByOrg(supabase, orgId) {
      return supabase
        .from('class_schedules')
        .select(CLASS_SCHEDULE_SELECT)
        .eq('org_id', orgId);
    }
    export async function getParticipants(supabase, orgId, ids) {
      return supabase.from('class_schedule_participants').select('*').in('schedule_id', ids);
    }
  `;
  const filePath = 'apps/web/lib/schedules/queries/class-schedule.query.ts';
  const usage = {
    [filePath]: Object.fromEntries(
      findTableAccesses(filePath, legacy).map(({ table, line }) => [table, [line]]),
    ),
  };

  assert.equal(evaluate(usage).length, 2);
});

test('web and mobile read no table directly, and there is no baseline left', () => {
  assert.deepEqual(evaluate(collectTableAccesses()), []);
  assert.equal(fs.existsSync('scripts/frontend-table-access-baseline.json'), false);
});
