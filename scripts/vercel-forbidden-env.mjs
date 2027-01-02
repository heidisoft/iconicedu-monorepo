// Lists the Vercel project variables web must never hold (ADR-039).
//
// The production sync pipes Vercel's env list
// (GET /v10/projects/:id/env, every target) into this script with the path of
// the rendered `vercel-forbidden.json` (from `vercelForbidden` in
// ops/env/production.env.json). It prints one "id key targets" line per
// forbidden variable, which the sync deletes and then checks again. A response
// that is not an env list fails, so the sync never mistakes an API error for
// "nothing to remove".
import fs from 'node:fs';

/** Returns `[{ id, key, targets }]` for every variable whose key is forbidden. */
export function findForbiddenEnvs(response, forbidden) {
  if (!response || !Array.isArray(response.envs)) {
    throw new Error('Expected a Vercel env list with an "envs" array.');
  }
  const names = new Set(forbidden);
  return response.envs
    .filter((env) => names.has(env.key))
    .map((env) => ({
      id: env.id,
      key: env.key,
      targets: Array.isArray(env.target) ? env.target : [env.target].filter(Boolean),
    }));
}

export function formatForbiddenEnvs(envs) {
  return envs
    .map(({ id, key, targets }) => `${id} ${key} ${targets.join(',')}\n`)
    .join('');
}

function main() {
  const [listPath] = process.argv.slice(2);
  if (!listPath)
    throw new Error('Usage: vercel-forbidden-env.mjs <vercel-forbidden.json>');
  const forbidden = JSON.parse(fs.readFileSync(listPath, 'utf8'));
  const response = JSON.parse(fs.readFileSync(0, 'utf8'));
  process.stdout.write(formatForbiddenEnvs(findForbiddenEnvs(response, forbidden)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
