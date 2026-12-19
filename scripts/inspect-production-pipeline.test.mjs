import assert from 'node:assert/strict';
import test from 'node:test';

import { buildReport } from './inspect-production-pipeline.mjs';

test('redacts query text and limits table diagnostics to the pipeline allowlist', () => {
  const report = buildReport((command) => {
    if (command === 'outliers') {
      return { rows: [{ query: 'select secret_literal', ncalls: '1,200' }] };
    }
    if (command === 'long-running-queries' || command === 'blocking') {
      return { rows: [{ query: 'select private_data' }] };
    }
    if (command === 'db-stats') {
      return {
        rows: [{ name: 'postgres', database_size: '1 GB', host: 'secret.example' }],
      };
    }
    return {
      rows: [
        { name: 'public.activity_feed_items', rowcount: '10' },
        { name: 'private.unrelated', rowcount: '20' },
      ],
    };
  });

  const rendered = JSON.stringify(report);
  assert.equal(report.outliers.totalCalls, 1200);
  assert.equal(report['long-running-queries'].count, 1);
  assert.equal(report['vacuum-stats'].length, 1);
  assert.doesNotMatch(rendered, /secret_literal|private_data|secret\.example/);
  assert.doesNotMatch(rendered, /private\.unrelated/);
});
