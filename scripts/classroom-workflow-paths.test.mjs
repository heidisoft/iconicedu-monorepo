import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

for (const [name, included, excluded] of [
  [
    'classroom-web-e2e',
    [
      'apps/web/components/live-sessions/zoom-video/meeting.tsx',
      'apps/web/components/screen-annotations/annotation.tsx',
      'apps/web/components/whiteboard/board.tsx',
      'apps/web/lib/live-sessions/meeting.ts',
      'apps/web/app/(public)/visual-test/zoom-meeting/page.tsx',
      'apps/web/e2e/meeting-roles-audio.spec.ts',
      'apps/web/e2e/live-session-setup.spec.ts',
      'apps/web/e2e/zoom-media-stability.spec.ts',
      'apps/web/e2e/recording-share-compositor.spec.ts',
      'apps/web/e2e/focused-fullscreen.spec.ts',
      'scripts/classroom-e2e.mjs',
      'packages/ui-web/src/button.tsx',
      'apps/web/next.config.js',
    ],
    [
      'apps/web/app/(app)/[orgSlug]/messages/page.tsx',
      'apps/web/lib/referrals/referral.ts',
      'apps/web/e2e/marketing-smoke.spec.ts',
      'apps/mobile/src/components/classroom/native-classroom.tsx',
      'packages/ui-native/src/button.tsx',
    ],
  ],
  [
    'native-classroom-e2e',
    [
      'apps/mobile/src/components/classroom/native-classroom.tsx',
      'apps/mobile/src/lib/classroom/meeting-controller.ts',
      'apps/mobile/src/providers/native-classroom-sdk-provider.tsx',
      'apps/mobile/app/classroom/[sessionId].tsx',
      'apps/mobile/app/classroom-call/[callId].tsx',
      'apps/mobile/app/classroom-fixture.tsx',
      'apps/mobile/app/_layout.tsx',
      'apps/mobile/plugins/with-native-classroom.js',
      'apps/mobile/android/app/build.gradle',
      'apps/mobile/ios/Podfile',
      'apps/mobile/.maestro/classroom-ui.yaml',
      'apps/mobile/scripts/native-classroom-e2e.sh',
      '.github/actions/setup-native-classroom-test/action.yml',
      'packages/ui-native/src/button.tsx',
      'apps/mobile/app.config.js',
    ],
    [
      'apps/mobile/src/components/messages/message-input.tsx',
      'apps/mobile/.maestro/message-audiences.yaml',
      'apps/mobile/src/hooks/use-upcoming-sessions.ts',
      'apps/mobile/app/(app)/settings/account-info.tsx',
      'apps/web/components/live-sessions/meeting.tsx',
      'packages/ui-web/src/button.tsx',
    ],
  ],
]) {
  const workflow = parse(
    readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8'),
  );
  const runsFor = (file) =>
    workflow.on.pull_request.paths.some((pattern) => matchesGlob(file, pattern));
  test(`${name} preserves manual dispatch and main target`, () => {
    assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
    assert.deepEqual(workflow.on.pull_request.branches, ['main']);
  });
  test(`${name} includes classroom and runtime dependencies`, () => {
    for (const file of [
      ...included,
      'pnpm-lock.yaml',
      'package.json',
      '.nvmrc',
      'tsconfig.base.json',
      'packages/live-sessions-core/src/index.ts',
      `.github/workflows/${name}.yml`,
    ]) {
      assert.ok(runsFor(file), `Expected workflow for ${file}`);
    }
  });
  test(`${name} skips unrelated features and documentation`, () => {
    for (const file of [
      ...excluded,
      'apps/api/src/modules/schedules/schedules.service.ts',
      'docs/getting-started/setup.md',
    ]) {
      assert.ok(!runsFor(file), `Unexpected workflow for ${file}`);
    }
  });
}
