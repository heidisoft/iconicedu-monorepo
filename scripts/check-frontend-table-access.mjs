// Guards the "frontend table access goes through apps/api" boundary (issue #248).
//
// apps/web and apps/mobile still contain legacy direct Supabase table reads. This
// guard ratchets them down instead of failing on all of them at once:
//
//   1. Files under API_ONLY_PATHS may never query a table directly — their reads
//      have already been moved behind apps/api.
//   2. Any other `<client>.from('<table>')` must be listed for that exact file in
//      the baseline. New files, or new tables in an existing file, fail.
//   3. Baseline entries that no longer match the code fail too, so the baseline
//      shrinks as reads migrate (run with --write-baseline to regenerate).
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const FRONTEND_ROOTS = ['apps/web', 'apps/mobile'];
export const BASELINE_PATH = 'scripts/frontend-table-access-baseline.json';
export const DYNAMIC_TABLE = '<dynamic>';

/** Path prefixes whose reads have fully moved behind apps/api. Code here may never
 * query a table directly, whatever the baseline says. */
export const API_ONLY_PATHS = new Map([
  [
    'apps/web/lib/schedules/',
    'GET /schedules/calendar via getScheduleCalendar (apps/web/lib/api/schedules.ts)',
  ],
  [
    'apps/web/app/actions/update-class-schedule-session.ts',
    'GET /schedules/session/context via getClassScheduleSessionContext (apps/web/lib/api/schedules.ts)',
  ],
  [
    'apps/web/app/actions/split-class-schedule-session.ts',
    'GET /schedules/session/context via getClassScheduleSessionContext (apps/web/lib/api/schedules.ts)',
  ],
  [
    'apps/web/app/actions/cancel-class-schedule-session.ts',
    'POST /schedules/session/cancel (the API resolves the schedule itself)',
  ],
  // ADR-038 phase 0: activity projection and suppression run in apps/api only.
  [
    'apps/web/lib/activity-feed/projector/',
    'the activity worker in apps/api (apps/api/src/lib/activity-feed/projector)',
  ],
  [
    'apps/web/lib/activity-feed/suppression/',
    'the activity worker in apps/api (apps/api/src/lib/activity-feed/suppression)',
  ],
  // ADR-038 phase 1: reads that apps/api already served, or now serves.
  [
    'apps/web/lib/activity-feed/',
    'GET /activity-feed via buildActivityFeedForProfile (apps/web/lib/activity-feed/builders)',
  ],
  ['apps/web/app/api/activity-feed/', 'POST /activity-feed/read on apps/api'],
  ['apps/web/app/api/presence/', 'POST /presence on apps/api'],
  [
    'apps/web/lib/onboarding/',
    'GET and PUT /onboarding/profile-status (apps/web/lib/api/onboarding-status.ts)',
  ],
  [
    'apps/mobile/src/lib/api/spaces/',
    'GET /spaces/channel-meta and the other /spaces routes',
  ],
  // ADR-038 phase 2: writes that used the service role from web.
  [
    'apps/web/lib/live-sessions/',
    'POST /live-session-webhooks/:provider on apps/api (the web route only relays)',
  ],
  [
    'apps/web/app/api/webhooks/live-sessions/',
    'POST /live-session-webhooks/:provider via relayToApi (apps/web/lib/api/http-client.ts)',
  ],
  [
    'apps/web/app/api/admin/activity/',
    'GET, POST and DELETE /admin/activity/suppression on apps/api',
  ],
  [
    'apps/web/app/api/admin/settings/subjects/',
    'GET, POST and PATCH /admin/settings/subjects on apps/api',
  ],
  [
    'apps/web/lib/subjects/',
    'GET /subject-catalog/options via getSubjectOptions (apps/web/lib/api/subject-catalog.ts)',
  ],
  [
    'apps/web/app/actions/messages.ts',
    'DELETE /messages/:id, PUT /messages/:id/saved and POST /reactions/toggle on apps/api',
  ],
  [
    'apps/web/app/actions/family-invite.ts',
    'POST and DELETE /family-invites on apps/api',
  ],
  [
    'apps/web/lib/sidebar/loadSidebarContext.ts',
    'POST /family-invites/auto-accept on apps/api',
  ],
  // ADR-038 phase 3a: inviting and removing people.
  [
    'apps/web/app/(app)/[orgSlug]/admin/users/',
    'POST /admin/users/:orgId/invites, …/accounts/:accountId/invite and DELETE …/accounts/:accountId',
  ],
  ['apps/web/app/api/admin/users/', 'the /admin/users/:orgId routes on apps/api'],
  [
    'apps/web/app/actions/remove-family-member.ts',
    'DELETE /profiles/:id/family-child on apps/api',
  ],
  // ADR-038 phase 3b: what people change in their own settings.
  [
    'apps/web/app/(app)/[orgSlug]/sidebar-shell.tsx',
    'PUT /profiles/:id/basics, /preferences, /avatar, /staff-details, /child-details, /educator-details, PUT /accounts/:id/contacts and GET /channels/dms on apps/api',
  ],
  // ADR-038 phase 3c: mobile onboarding.
  [
    'apps/mobile/src/lib/api/onboarding/',
    'PUT /accounts/:id/contacts, POST /accounts/:id/onboarding-complete, PUT /profiles/:id/onboarding/student, /onboarding/teaching and /educator-availability on apps/api',
  ],
  // ADR-038 phase 3d: the dashboard class request.
  ['apps/web/lib/dashboard/class-request', 'POST /onboarding/class-request on apps/api'],
  [
    'apps/web/app/api/dashboard/class-requests/',
    'POST /onboarding/class-request on apps/api',
  ],
  // ADR-038 phase 3e: a tutor's availability.
  [
    'apps/web/app/actions/educator-availability.ts',
    'PUT /profiles/:id/educator-availability on apps/api',
  ],
  // ADR-038 phase 4a: entering a workspace.
  ['apps/web/lib/accounts/getOrCreateAccount', 'POST /accounts/enter on apps/api'],
  [
    'apps/web/lib/sidebar/user/buildSidebarUser',
    'GET /accounts/:id/sidebar-user on apps/api',
  ],
  // ADR-038 phase 4d: who the person is in a workspace.
  ['apps/web/lib/org/queries/org.query', 'GET /org-directory/… on apps/api'],
  ['apps/web/lib/profile/queries/roles.query', 'GET /accounts/mine on apps/api'],
  [
    'apps/web/lib/family-view/',
    'POST /accounts/:id/family-view and GET /accounts/mine on apps/api',
  ],
  [
    'apps/web/lib/profile/queries/active-profile.query',
    'POST /accounts/:id/family-view on apps/api',
  ],
  [
    'apps/web/lib/profile/queries/guardian.query',
    'POST /accounts/:id/family-view on apps/api',
  ],
  // ADR-038 phase 4e: signing in and choosing a persona.
  [
    'apps/web/app/api/accounts/',
    'POST /accounts/sign-in and /accounts/login-eligibility on apps/api',
  ],
  ['apps/web/app/(auth)/', 'GET /accounts/mine and /org-directory/… on apps/api'],
  ['apps/web/lib/auth/', 'GET /org-directory/default on apps/api'],
  ['apps/web/app/actions/add-persona', 'POST /accounts/:id/personas on apps/api'],
  [
    'apps/web/app/actions/switch-active-persona',
    'PUT /accounts/:id/active-profile on apps/api',
  ],
  // ADR-038 phase 5e: channels, their members and read states.
  [
    'apps/web/lib/channels/',
    'GET /channels/rows and /channels/read-states on apps/api (apps/web/lib/api/channel-rows.ts)',
  ],
  ['apps/web/lib/sidebar/', 'GET /channels/rows and /channels/read-states on apps/api'],
  // ADR-038 phase 5d: classrooms in the sidebar and on the classroom page.
  [
    'apps/web/lib/spaces/',
    'GET /spaces/relations and /spaces/by-channel/:channelId on apps/api',
  ],
  // ADR-038 phase 5c: a live session's attendance.
  [
    'apps/web/lib/admin/live-session-attendance',
    'GET /live-sessions/:sessionId/attendance on apps/api',
  ],
  // ADR-038 phase 5b: the classroom editor's save.
  [
    'apps/web/lib/admin/learning-space-update',
    'GET /admin/learning-spaces/:id on apps/api (apps/web/lib/api/admin-classrooms.ts)',
  ],
  // ADR-038 phase 5a: channel files, and the last direct reads in mobile.
  ['apps/mobile/', 'the typed helpers in apps/mobile/src/lib/api'],
  [
    'apps/web/app/api/messages/channel-files/',
    'GET /channels/:channelId/files on apps/api',
  ],
  [
    'apps/web/app/api/messages/file-download/',
    'GET /channels/:channelId/membership on apps/api',
  ],
  [
    'apps/web/lib/messages/builders/channel-messages.builder',
    'GET /channels/:channelId/files on apps/api',
  ],
  // ADR-038 phase 4f: the admin pages' people and families.
  ['apps/web/lib/accounts/', 'GET /accounts/mine and POST /accounts/sign-in on apps/api'],
  ['apps/web/lib/family/', 'GET /admin/users/:orgId/families on apps/api'],
  ['apps/web/lib/admin/families', 'GET /admin/users/:orgId/families on apps/api'],
  ['apps/web/lib/admin/participants', 'GET /admin/users/:orgId/participants on apps/api'],
  ['apps/web/lib/admin/learning-spaces.ts', 'GET /admin/learning-spaces on apps/api'],
  [
    'apps/web/app/(app)/[orgSlug]/admin/classrooms/',
    'GET /admin/users/:orgId/participants and POST /accounts/:id/family-view on apps/api',
  ],
  ['apps/web/app/(app)/[orgSlug]/dm/', 'POST /profiles/views on apps/api'],
  // ADR-038 phase 4c: anyone's profile as the app shows it.
  ['apps/web/lib/profile/builders/', 'POST /profiles/views on apps/api'],
  ...[
    'child',
    'educator',
    'staff',
    'presence',
    'family-link-invites',
    'notification-defaults',
    'notification-scoped-defaults',
  ].map((name) => [
    `apps/web/lib/profile/queries/${name}.query`,
    'POST /profiles/views on apps/api',
  ]),
]);

function apiOnlyReplacement(filePath) {
  for (const [prefix, replacement] of API_ONLY_PATHS) {
    if (filePath.startsWith(prefix)) return replacement;
  }
  return null;
}

const SOURCE_EXTENSION_PATTERN = /\.(?:ts|tsx)$/;
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.next',
  '.expo',
  'dist',
  'build',
  'coverage',
  'ios',
  'android',
  'e2e',
  '__tests__',
  '__mocks__',
]);
const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:ts|tsx)$/;

function isNonTableReceiver(receiver, sourceFile) {
  // Array.from, Buffer.from, Uint8Array.from, etc.
  if (ts.isIdentifier(receiver) && /^[A-Z]/.test(receiver.text)) return true;
  // supabase.storage.from('bucket') is Storage, not a table.
  if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'storage') {
    return true;
  }
  if (ts.isIdentifier(receiver) && /storage$/i.test(receiver.getText(sourceFile))) {
    return true;
  }
  return false;
}

/** Returns `[{ table, line }]` for every Supabase-style `.from(...)` table read. */
export function findTableAccesses(filePath, source) {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const accesses = [];

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'from' &&
      node.arguments.length >= 1 &&
      !isNonTableReceiver(node.expression.expression, sourceFile)
    ) {
      const [arg] = node.arguments;
      const table =
        ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)
          ? arg.text
          : DYNAMIC_TABLE;
      const { line } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      );
      accesses.push({ table, line: line + 1 });
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return accesses;
}

function listSourceFiles(directory) {
  if (!fs.existsSync(directory)) return [];

  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name) ? [] : listSourceFiles(entryPath);
    }
    return SOURCE_EXTENSION_PATTERN.test(entry.name) &&
      !TEST_FILE_PATTERN.test(entry.name)
      ? [entryPath]
      : [];
  });
}

/** `{ [posixPath]: { [table]: line[] } }` for the given roots. */
export function collectTableAccesses(roots = FRONTEND_ROOTS, readFile = fs.readFileSync) {
  const usage = {};
  for (const root of roots) {
    for (const filePath of listSourceFiles(root)) {
      const posixPath = filePath.split(path.sep).join('/');
      for (const { table, line } of findTableAccesses(
        posixPath,
        readFile(filePath, 'utf8'),
      )) {
        usage[posixPath] ??= {};
        (usage[posixPath][table] ??= []).push(line);
      }
    }
  }
  return usage;
}

export function toBaseline(usage) {
  const files = {};
  for (const filePath of Object.keys(usage).sort()) {
    if (apiOnlyReplacement(filePath)) continue;
    files[filePath] = Object.keys(usage[filePath]).sort();
  }
  return { files };
}

/** Compares current usage against the baseline. Returns human-readable violations. */
export function evaluate(usage, baseline) {
  const violations = [];
  const allowed = baseline?.files ?? {};

  for (const [filePath, tables] of Object.entries(usage)) {
    for (const [table, lines] of Object.entries(tables)) {
      const where = `${filePath}:${lines[0]}`;
      const replacement = apiOnlyReplacement(filePath);
      if (replacement) {
        violations.push(
          `${where} reads "${table}" directly, but this path is API-only; use ${replacement}.`,
        );
      } else if (!allowed[filePath]?.includes(table)) {
        violations.push(
          `${where} adds a direct Supabase read of "${table}". Frontend table access ` +
            'must go through apps/api (add or reuse an endpoint in apps/api and a ' +
            'client in lib/api/).',
        );
      }
    }
  }

  for (const [filePath, tables] of Object.entries(allowed)) {
    if (apiOnlyReplacement(filePath)) {
      violations.push(
        `${BASELINE_PATH} lists ${filePath}, but that path is API-only and cannot be baselined.`,
      );
      continue;
    }
    for (const table of tables) {
      if (!usage[filePath]?.[table]) {
        violations.push(
          `${BASELINE_PATH} still lists "${table}" for ${filePath}, which no longer ` +
            'reads it. Remove the stale entry (or run with --write-baseline) so it ' +
            'cannot be re-added silently.',
        );
      }
    }
  }

  return violations;
}

function main() {
  const usage = collectTableAccesses();

  if (process.argv.includes('--write-baseline')) {
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(toBaseline(usage), null, 2)}\n`);
    process.stdout.write(`Wrote ${BASELINE_PATH}.\n`);
    return;
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const violations = evaluate(usage, baseline);

  if (!violations.length) {
    process.stdout.write('Frontend table access guard passed.\n');
    return;
  }

  process.stderr.write('Frontend table access guard failed.\n');
  for (const violation of violations) process.stderr.write(`- ${violation}\n`);
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
