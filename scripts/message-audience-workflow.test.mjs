import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

const workflow = parse(
  readFileSync(
    new URL('../.github/workflows/message-audience-e2e.yml', import.meta.url),
    'utf8',
  ),
);
const paths = workflow.on.pull_request.paths;
const runsFor = (file) => paths.some((pattern) => matchesGlob(file, pattern));

test('audience E2E retains manual dispatch and its target branch', () => {
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
  assert.deepEqual(workflow.on.pull_request.branches, ['main']);
});

test('audience E2E runs for messaging and visibility/runtime dependencies', () => {
  for (const file of [
    'apps/api/src/modules/messages/messages.service.ts',
    'apps/api/src/modules/channels/channels.service.ts',
    'apps/api/src/modules/auth/auth.guard.ts',
    'apps/api/src/lib/messages/message-visibility.ts',
    'apps/api/src/lib/actor/resolve-actor-profile.ts',
    'apps/api/prisma/schema.prisma',
    'apps/mobile/src/components/messages/message-input.tsx',
    'apps/web/app/(app)/[orgSlug]/messages/messages-shell-client.tsx',
    'apps/web/app/(app)/[orgSlug]/layout.tsx',
    'apps/web/lib/data/channel-messages.ts',
    'apps/web/lib/messages/realtime/client.ts',
    'apps/web/lib/api/http-client.ts',
    'apps/web/lib/auth/requireAuthedUser.ts',
    'apps/web/e2e/message-audience-roles.local.spec.ts',
    'apps/web/e2e/channel-message-audiences.spec.ts',
    'apps/web/e2e/helpers/message-audience.ts',
    'apps/web/scripts/message-audience-e2e.mjs',
    'apps/web/playwright.config.js',
    'packages/utils/src/message-audience-policy.ts',
    'packages/shared-types/src/vm/message.ts',
    'packages/ui-web/src/components/message-input.tsx',
    'supabase/migrations/20261129000000_message_policy.sql',
    'supabase/seed.sql',
    'supabase/seeds/basic-scenarios.sql',
    'supabase/config.toml',
    'pnpm-lock.yaml',
    'apps/api/package.json',
    'package.json',
    '.nvmrc',
    '.github/workflows/message-audience-e2e.yml',
  ]) {
    assert.ok(runsFor(file), `Expected audience E2E for ${file}`);
  }
});

test('audience E2E skips unrelated feature and documentation changes', () => {
  for (const file of [
    'apps/api/src/modules/schedules/schedules.service.ts',
    'apps/api/src/modules/subjects/subjects.service.ts',
    'apps/web/app/(app)/[orgSlug]/admin/page.tsx',
    'apps/web/lib/whiteboard/tools.ts',
    'apps/web/lib/referrals/referral.ts',
    'apps/web/components/whiteboard/whiteboard.tsx',
    'apps/web/e2e/marketing-smoke.spec.ts',
    'apps/mobile/src/screens/onboarding.tsx',
    'packages/ui-native/src/button.tsx',
    'packages/live-sessions-core/src/index.ts',
    'supabase/tests/unrelated.test.sql',
    'docs/getting-started/setup.md',
    '.github/workflows/eas-update.yml',
  ]) {
    assert.ok(!runsFor(file), `Unexpected audience E2E for ${file}`);
  }
});
