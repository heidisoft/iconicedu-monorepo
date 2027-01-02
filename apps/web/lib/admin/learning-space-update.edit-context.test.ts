import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  createSupabaseServerClientMock,
  requireAdminAuthContextMock,
  publishActivityEventMock,
  apiPostMock,
  getAdminClassroomDetailMock,
} = vi.hoisted(() => ({
  createSupabaseServerClientMock: vi.fn(),
  requireAdminAuthContextMock: vi.fn(),
  publishActivityEventMock: vi.fn(),
  apiPostMock: vi.fn(),
  getAdminClassroomDetailMock: vi.fn(),
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: createSupabaseServerClientMock,
}));

vi.mock('@iconicedu/web/lib/admin/_auth-context', () => ({
  requireAdminAuthContext: requireAdminAuthContextMock,
}));

vi.mock('@iconicedu/web/lib/activity-feed/publisher/activity-publisher', () => ({
  publishActivityEvent: publishActivityEventMock,
}));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: vi.fn(() => ({ post: apiPostMock })),
}));

vi.mock('@iconicedu/web/lib/api/admin-classrooms', () => ({
  getAdminClassroomDetail: getAdminClassroomDetailMock,
}));

import type { LearningSpaceCreatePayload } from '@iconicedu/shared-types';
import { updateLearningSpaceFromPayload } from '@iconicedu/web/lib/admin/learning-space-update';

const payload: LearningSpaceCreatePayload = {
  basics: {
    title: 'Math Foundations',
    kind: 'small_group',
    iconKey: 'book-open',
    subject: 'Math',
    description: 'Weekly math fundamentals',
  },
  settings: { themeKey: 'teal', uiDefaults: null },
  liveSession: null,
  participants: [],
  schedules: [],
};

const client = { from: vi.fn() };

function detail(primaryChannelId: string | null) {
  return {
    classroom: { id: 'space-1', org_id: 'org-1' },
    primaryChannelId,
    context: {
      participantProfileIds: [],
      schedules: [],
      recurrences: [],
      exceptions: [],
      overrides: [],
      channel: null,
    },
  };
}

describe('updateLearningSpaceFromPayload classroom read', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminAuthContextMock.mockResolvedValue({
      orgId: 'org-1',
      profileId: 'profile-actor-1',
    });
    createSupabaseServerClientMock.mockResolvedValue(client);
  });

  it('reads the classroom, its primary channel and its edit snapshot from apps/api in one call', async () => {
    getAdminClassroomDetailMock.mockRejectedValue(new Error('stop after read'));

    await expect(updateLearningSpaceFromPayload('space-1', payload)).rejects.toThrow(
      'stop after read',
    );

    // The session (RLS-scoped) client is forwarded so apps/api receives the
    // caller's bearer token rather than any elevated credential.
    expect(getAdminClassroomDetailMock).toHaveBeenCalledTimes(1);
    expect(getAdminClassroomDetailMock).toHaveBeenCalledWith(client, 'org-1', 'space-1');
  });

  it('never reads a table directly', async () => {
    getAdminClassroomDetailMock.mockResolvedValue(detail('channel-1'));
    await updateLearningSpaceFromPayload('space-1', payload).catch(() => undefined);
    expect(client.from).not.toHaveBeenCalledWith('learning_spaces');
    expect(client.from).not.toHaveBeenCalledWith('learning_space_channels');
  });

  it('uses the caller-provided actor context org instead of re-resolving admin auth', async () => {
    getAdminClassroomDetailMock.mockRejectedValue(new Error('stop after read'));

    await expect(
      updateLearningSpaceFromPayload('space-1', payload, {
        orgId: 'org-2',
        actorProfileId: 'profile-actor-2',
      }),
    ).rejects.toThrow('stop after read');

    expect(requireAdminAuthContextMock).not.toHaveBeenCalled();
    expect(getAdminClassroomDetailMock).toHaveBeenCalledWith(client, 'org-2', 'space-1');
  });

  it('aborts the save without writing anything when the API read fails', async () => {
    getAdminClassroomDetailMock.mockRejectedValue(new Error('API 403: Forbidden'));

    await expect(updateLearningSpaceFromPayload('space-1', payload)).rejects.toThrow(
      'API 403: Forbidden',
    );

    expect(client.from).not.toHaveBeenCalled();
    expect(apiPostMock).not.toHaveBeenCalled();
    expect(publishActivityEventMock).not.toHaveBeenCalled();
  });

  it('says the class is not found when apps/api has no such classroom', async () => {
    getAdminClassroomDetailMock.mockResolvedValue(null);
    await expect(updateLearningSpaceFromPayload('space-1', payload)).rejects.toThrow(
      'Class not found',
    );
    expect(apiPostMock).not.toHaveBeenCalled();
  });

  it('stops when the classroom has no primary channel', async () => {
    getAdminClassroomDetailMock.mockResolvedValue(detail(null));
    await expect(updateLearningSpaceFromPayload('space-1', payload)).rejects.toThrow(
      'Primary channel not found',
    );
    expect(apiPostMock).not.toHaveBeenCalled();
  });

  // Regression guard for #248: the admin editor must not construct a
  // service-role (RLS-bypassing) Supabase client in apps/web.
  it('does not import the service-role Supabase client', () => {
    const source = readFileSync(join(__dirname, 'learning-space-update.ts'), 'utf8');
    expect(source).not.toMatch(/lib\/supabase\/service/);
    expect(source).not.toMatch(/createSupabaseServiceClient/);
  });
});
