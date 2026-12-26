import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  collectServiceRoleUses,
  evaluate,
  findServiceRoleUses,
} from './check-frontend-service-role.mjs';

test('finds the key named in env reads, strings and properties', () => {
  const uses = findServiceRoleUses(
    'apps/web/lib/example.ts',
    `
      const a = process.env.SUPABASE_SERVICE_ROLE_KEY;
      const b = process.env['SERVICE_ROLE_KEY'];
      const c = { supabaseServiceRoleKey: key };
      requireEnv('SUPABASE_SERVICE_ROLE_KEY');
    `,
  );

  assert.deepEqual(
    uses.map(({ line }) => line),
    [2, 3, 4, 5],
  );
});

test('finds static, re-exported, dynamic and required service-client modules', () => {
  const uses = findServiceRoleUses(
    'apps/web/lib/example.ts',
    `
      import { createSupabaseServiceClient } from '@iconicedu/web/lib/supabase/service';
      import type { SupabaseServiceClient } from '../supabase/service.ts';
      export { createSupabaseServiceClient } from './supabase/service';
      const mod = await import('@/lib/supabase/service');
      const old = require('../../lib/supabase/service');
    `,
  );

  assert.deepEqual(
    uses.map(({ line }) => line),
    [2, 3, 4, 5, 6],
  );
});

test('ignores comments, the server and browser clients, and unrelated names', () => {
  const uses = findServiceRoleUses(
    'apps/web/lib/example.ts',
    `
      // SUPABASE_SERVICE_ROLE_KEY stays in apps/api.
      /* import from 'lib/supabase/service' */
      import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
      import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
      import { serviceWorker } from './service-worker';
      const role = 'service_role_label';
    `,
  );

  assert.deepEqual(uses, []);
});

test('evaluate reports every use with its file and line', () => {
  const violations = evaluate({
    'apps/web/lib/a.ts': [{ line: 3, text: 'SUPABASE_SERVICE_ROLE_KEY' }],
    'apps/mobile/src/b.ts': [{ line: 9, text: "'../supabase/service'" }],
  });

  assert.equal(violations.length, 2);
  assert.match(violations[0], /^apps\/web\/lib\/a\.ts:3 /);
  assert.match(violations[1], /^apps\/mobile\/src\/b\.ts:9 /);
  assert.match(violations[0], /apps\/api/);
});

test('scans app code and skips e2e, scripts and test files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'service-role-guard-'));
  const write = (relative, source) => {
    const filePath = path.join(root, relative);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, source);
  };
  const leak = 'export const key = process.env.SUPABASE_SERVICE_ROLE_KEY;\n';
  write('web/lib/leak.ts', leak);
  write('web/app/page.tsx', `import x from '../lib/supabase/service';\n`);
  write('web/next.config.mjs', leak);
  write('web/e2e/helpers/admin.ts', leak);
  write('web/scripts/booking-e2e.mjs', leak);
  write('web/lib/leak.test.ts', leak);
  write('web/lib/__tests__/leak.ts', leak);
  write('web/lib/__mocks__/leak.ts', leak);
  write('web/node_modules/pkg/index.js', leak);

  try {
    const usage = collectServiceRoleUses([path.join(root, 'web')]);
    const files = Object.keys(usage).map((file) =>
      path.relative(root, file).split(path.sep).join('/'),
    );
    assert.deepEqual(files.sort(), [
      'web/app/page.tsx',
      'web/lib/leak.ts',
      'web/next.config.mjs',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the frontends hold no service-role key or client today', () => {
  assert.deepEqual(evaluate(collectServiceRoleUses()), []);
});
