import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { findForbiddenEnvs, formatForbiddenEnvs } from './vercel-forbidden-env.mjs';

const response = {
  envs: [
    { id: 'env_1', key: 'SUPABASE_SERVICE_ROLE_KEY', target: ['production'] },
    { id: 'env_2', key: 'NEXT_PUBLIC_SUPABASE_URL', target: ['production', 'preview'] },
    { id: 'env_3', key: 'SUPABASE_SERVICE_ROLE_KEY', target: ['preview', 'development'] },
    { id: 'env_4', key: 'API_URL', target: 'production' },
  ],
};

test('finds every variable with a forbidden name, whatever its target', () => {
  assert.deepEqual(findForbiddenEnvs(response, ['SUPABASE_SERVICE_ROLE_KEY']), [
    { id: 'env_1', key: 'SUPABASE_SERVICE_ROLE_KEY', targets: ['production'] },
    {
      id: 'env_3',
      key: 'SUPABASE_SERVICE_ROLE_KEY',
      targets: ['preview', 'development'],
    },
  ]);
});

test('finds nothing when no forbidden name is present or none is forbidden', () => {
  assert.deepEqual(findForbiddenEnvs(response, ['SOME_OTHER_KEY']), []);
  assert.deepEqual(findForbiddenEnvs(response, []), []);
  assert.deepEqual(findForbiddenEnvs({ envs: [] }, ['SUPABASE_SERVICE_ROLE_KEY']), []);
});

test('accepts a single target given as a string', () => {
  assert.deepEqual(findForbiddenEnvs(response, ['API_URL']), [
    { id: 'env_4', key: 'API_URL', targets: ['production'] },
  ]);
});

test('rejects a response that is not a Vercel env list', () => {
  assert.throws(() => findForbiddenEnvs({ error: { code: 'forbidden' } }, ['X']), /envs/);
  assert.throws(() => findForbiddenEnvs(null, ['X']), /envs/);
});

test('formats one "id key targets" line per variable for the shell', () => {
  assert.equal(
    formatForbiddenEnvs(findForbiddenEnvs(response, ['SUPABASE_SERVICE_ROLE_KEY'])),
    'env_1 SUPABASE_SERVICE_ROLE_KEY production\n' +
      'env_3 SUPABASE_SERVICE_ROLE_KEY preview,development\n',
  );
  assert.equal(formatForbiddenEnvs([]), '');
});

test('the command reads the response on stdin and the list from a file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vercel-forbidden-'));
  const listPath = path.join(dir, 'vercel-forbidden.json');
  fs.writeFileSync(listPath, JSON.stringify(['SUPABASE_SERVICE_ROLE_KEY']));
  try {
    const found = spawnSync(
      process.execPath,
      ['scripts/vercel-forbidden-env.mjs', listPath],
      {
        input: JSON.stringify(response),
        encoding: 'utf8',
      },
    );
    assert.equal(found.status, 0);
    assert.equal(found.stdout.split('\n').filter(Boolean).length, 2);

    const broken = spawnSync(
      process.execPath,
      ['scripts/vercel-forbidden-env.mjs', listPath],
      {
        input: '{"error":{}}',
        encoding: 'utf8',
      },
    );
    assert.notEqual(broken.status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
