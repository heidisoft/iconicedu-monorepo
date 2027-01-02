// Checks that every key in the feature flag catalogue exists, with a description, in each PostHog
// project an environment reads flags from (ADR-034). A key missing in a project evaluates as off
// there, which is safe but silent, so this check makes it visible.
//
// Usage: pnpm check:posthog-flags
// Needs POSTHOG_PERSONAL_API_KEY (a personal API key with feature_flag:read). It is read from the
// environment, or from apps/api/.env when present. Never printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE_PATH = 'packages/shared-types/src/shared/feature-flags.ts';
const DEFAULT_HOST = 'https://t.iconicedu.lk';

// Project ids are not secret. Override with POSTHOG_FLAG_PROJECTS="Label:id,Label:id".
export const DEFAULT_PROJECTS = [
  { label: 'Development', id: 770907 },
  { label: 'Production', id: 275837 },
];

export function parseProjects(value) {
  if (!value?.trim()) return DEFAULT_PROJECTS;
  return value.split(',').map((entry) => {
    const [label, id] = entry.split(':').map((part) => part.trim());
    if (!label || !/^\d+$/.test(id ?? '')) {
      throw new Error(
        `POSTHOG_FLAG_PROJECTS entry "${entry}" must look like Label:12345`,
      );
    }
    return { label, id: Number(id) };
  });
}

export function readCatalogueKeys(source) {
  const block = source.match(
    /export const platformFeatureFlagKeys = \{([\s\S]*?)\}\s*as const/,
  );
  if (!block) throw new Error(`platformFeatureFlagKeys not found in ${CATALOGUE_PATH}`);
  const keys = [...block[1].matchAll(/:\s*'([a-z0-9-]+)'/g)].map((match) => match[1]);
  if (!keys.length) throw new Error('platformFeatureFlagKeys has no keys');
  return keys;
}

/**
 * @param {{ catalogueKeys: string[], projects: { label: string, flags: { key: string, name?: string | null, deleted?: boolean }[] }[] }} input
 * @returns {{ problems: { project: string, key: string, code: 'missing' | 'no-description' }[], extra: { project: string, key: string }[] }}
 */
export function evaluateFlagCatalogue({ catalogueKeys, projects }) {
  const catalogue = new Set(catalogueKeys);
  const problems = [];
  const extra = [];
  for (const project of projects) {
    const byKey = new Map(
      project.flags.filter((flag) => !flag.deleted).map((flag) => [flag.key, flag]),
    );
    for (const key of catalogueKeys) {
      const flag = byKey.get(key);
      if (!flag) problems.push({ project: project.label, key, code: 'missing' });
      else if (!flag.name?.trim())
        problems.push({ project: project.label, key, code: 'no-description' });
    }
    for (const key of byKey.keys()) {
      if (!catalogue.has(key)) extra.push({ project: project.label, key });
    }
  }
  return { problems, extra };
}

function readEnvFile(file) {
  try {
    return Object.fromEntries(
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /^[A-Z0-9_]+=/.test(line))
        .map((line) => {
          const index = line.indexOf('=');
          return [
            line.slice(0, index),
            line
              .slice(index + 1)
              .trim()
              .replace(/^["']|["']$/g, ''),
          ];
        }),
    );
  } catch {
    return {};
  }
}

async function listFlags({ host, apiKey, projectId }) {
  const flags = [];
  let url = `${host}/api/projects/${projectId}/feature_flags/?limit=200`;
  while (url) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
    if (!response.ok) {
      throw new Error(
        `PostHog project ${projectId}: HTTP ${response.status} listing feature flags`,
      );
    }
    const page = await response.json();
    flags.push(...page.results);
    url = page.next;
  }
  return flags;
}

async function main() {
  const fileEnv = readEnvFile(path.join(ROOT, 'apps/api/.env'));
  const apiKey = process.env.POSTHOG_PERSONAL_API_KEY || fileEnv.POSTHOG_PERSONAL_API_KEY;
  if (!apiKey) {
    process.stderr.write(
      'PostHog flag catalogue check needs POSTHOG_PERSONAL_API_KEY (feature_flag:read).\n',
    );
    process.exitCode = 1;
    return;
  }
  const host = (process.env.POSTHOG_HOST || fileEnv.POSTHOG_HOST || DEFAULT_HOST).replace(
    /\/$/,
    '',
  );
  const projects = parseProjects(process.env.POSTHOG_FLAG_PROJECTS);
  const catalogueKeys = readCatalogueKeys(
    fs.readFileSync(path.join(ROOT, CATALOGUE_PATH), 'utf8'),
  );

  const withFlags = [];
  for (const project of projects) {
    withFlags.push({
      label: project.label,
      flags: await listFlags({ host, apiKey, projectId: project.id }),
    });
  }
  const { problems, extra } = evaluateFlagCatalogue({
    catalogueKeys,
    projects: withFlags,
  });

  if (extra.length) {
    process.stdout.write(
      'PostHog flags outside the catalogue (not read by code; delete when retired):\n',
    );
    for (const item of extra) process.stdout.write(`  ${item.project}: ${item.key}\n`);
  }
  if (!problems.length) {
    process.stdout.write(
      `PostHog flag catalogue check passed: ${catalogueKeys.length} keys in ${projects.map((p) => p.label).join(' and ')}.\n`,
    );
    return;
  }
  process.stderr.write('PostHog flag catalogue check failed.\n');
  for (const problem of problems) {
    const what =
      problem.code === 'missing'
        ? 'is missing (or archived). Create it, off'
        : 'has no description. Copy it from docs/codebase/FEATURE_FLAGS.md';
    process.stderr.write(`- ${problem.project}: ${problem.key} ${what}.\n`);
  }
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(
      `PostHog flag catalogue check could not run: ${error.message}\n`,
    );
    process.exitCode = 1;
  });
}
