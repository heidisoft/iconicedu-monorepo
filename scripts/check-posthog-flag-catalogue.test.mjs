import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  DEFAULT_PROJECTS,
  evaluateFlagCatalogue,
  parseProjects,
  readCatalogueKeys,
} from './check-posthog-flag-catalogue.mjs';

const project = (label, flags) => ({ label, flags });

test('passes when every catalogue key exists with a description in every project', () => {
  const flags = [
    { key: 'enable-a', name: 'Gates A.' },
    { key: 'enable-b', name: 'Gates B.' },
  ];
  const result = evaluateFlagCatalogue({
    catalogueKeys: ['enable-a', 'enable-b'],
    projects: [project('Development', flags), project('Production', flags)],
  });

  assert.deepEqual(result, { problems: [], extra: [] });
});

test('reports a key missing in one project only', () => {
  const result = evaluateFlagCatalogue({
    catalogueKeys: ['enable-a'],
    projects: [
      project('Development', [{ key: 'enable-a', name: 'Gates A.' }]),
      project('Production', []),
    ],
  });

  assert.deepEqual(result.problems, [
    { project: 'Production', key: 'enable-a', code: 'missing' },
  ]);
});

test('treats a deleted flag as missing', () => {
  const result = evaluateFlagCatalogue({
    catalogueKeys: ['enable-a'],
    projects: [
      project('Production', [{ key: 'enable-a', name: 'Gates A.', deleted: true }]),
    ],
  });

  assert.equal(result.problems[0].code, 'missing');
});

test('reports an empty or blank description', () => {
  const result = evaluateFlagCatalogue({
    catalogueKeys: ['enable-a', 'enable-b'],
    projects: [
      project('Development', [
        { key: 'enable-a', name: '' },
        { key: 'enable-b', name: '   ' },
      ]),
    ],
  });

  assert.deepEqual(
    result.problems.map((problem) => problem.code),
    ['no-description', 'no-description'],
  );
});

test('lists flags outside the catalogue without failing', () => {
  const result = evaluateFlagCatalogue({
    catalogueKeys: ['enable-a'],
    projects: [
      project('Production', [
        { key: 'enable-a', name: 'Gates A.' },
        { key: 'enable-retired', name: 'Retired.' },
      ]),
    ],
  });

  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.extra, [{ project: 'Production', key: 'enable-retired' }]);
});

test('reads every key of the real catalogue', () => {
  const keys = readCatalogueKeys(
    fs.readFileSync(
      new URL('../packages/shared-types/src/shared/feature-flags.ts', import.meta.url),
      'utf8',
    ),
  );

  assert.ok(keys.includes('enable-message-pinning'));
  assert.ok(keys.includes('mobile-min-app-version'));
  assert.equal(new Set(keys).size, keys.length);
});

test('fails loudly when the catalogue cannot be found', () => {
  assert.throws(
    () => readCatalogueKeys('export const somethingElse = {};'),
    /platformFeatureFlagKeys/,
  );
});

test('parses project overrides and defaults to Development and Production', () => {
  assert.deepEqual(parseProjects(undefined), DEFAULT_PROJECTS);
  assert.deepEqual(parseProjects('Staging:42, Production:7'), [
    { label: 'Staging', id: 42 },
    { label: 'Production', id: 7 },
  ]);
  assert.throws(() => parseProjects('Staging'), /Label:12345/);
});
