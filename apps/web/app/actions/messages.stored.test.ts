import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteMessageAction, toggleSavedMessageAction } from './messages';
import {
  createFakeSupabase,
  type FakeSupabase,
} from '@iconicedu/web/lib/testing/fake-supabase';

/**
 * Characterization (ADR-038 phase 2), written before these writes move to
 * apps/api: what the tables hold after deleting and saving messages.
 */
let session: FakeSupabase;
let service: FakeSupabase;
const apiDelete = vi.fn(async () => ({ success: true }));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => session),
}));
vi.mock('@iconicedu/web/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => service),
}));
vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({
  requireAuthedUser: vi.fn(async () => ({ id: 'auth-user' })),
}));
vi.mock('@iconicedu/web/lib/family-view/effective-profile', () => ({
  resolveEffectiveProfileForAuthUserInOrg: vi.fn(async () => ({
    account: { id: 'account-1', org_id: 'org-1' },
    effectiveProfile: { id: 'profile-1' },
  })),
}));
vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => ({ delete: apiDelete }),
}));

const NOW_FIELDS = { deleted_at: null };

describe('deleteMessageAction — activity it withdraws', () => {
  beforeEach(() => {
    session = createFakeSupabase();
    service = createFakeSupabase({
      activity_events: [
        {
          id: 'e-msg',
          org_id: 'org-1',
          object_ref: { kind: 'message', id: 'm-1' },
          ...NOW_FIELDS,
        },
        {
          id: 'e-other',
          org_id: 'org-1',
          object_ref: { kind: 'message', id: 'm-2' },
          ...NOW_FIELDS,
        },
        {
          id: 'e-x-org',
          org_id: 'org-2',
          object_ref: { kind: 'message', id: 'm-1' },
          ...NOW_FIELDS,
        },
      ],
      activity_feed_items: [
        { id: 'i-1', org_id: 'org-1', source_event_id: 'e-msg', ...NOW_FIELDS },
        { id: 'i-2', org_id: 'org-1', source_event_id: 'e-other', ...NOW_FIELDS },
      ],
    });
  });

  it('soft-deletes only the message’s events and the feed items they made', async () => {
    await deleteMessageAction({ orgId: 'org-1', messageId: 'm-1' });

    expect(apiDelete).toHaveBeenCalledWith('/messages/m-1', {
      orgId: 'org-1',
      profileId: 'profile-1',
    });
    const deleted = (table: string) =>
      service.tables[table]!.filter((row) => row.deleted_at).map((row) => row.id);
    expect(deleted('activity_events')).toEqual(['e-msg']);
    expect(deleted('activity_feed_items')).toEqual(['i-1']);
    expect(service.tables.activity_events![0]).toMatchObject({
      deleted_by: 'profile-1',
      updated_by: 'profile-1',
    });
  });

  it('withdraws nothing when the API refuses the delete', async () => {
    apiDelete.mockRejectedValueOnce(new Error('Forbidden'));
    await expect(
      deleteMessageAction({ orgId: 'org-1', messageId: 'm-1' }),
    ).rejects.toThrow('Forbidden');
    expect(service.tables.activity_events!.every((row) => !row.deleted_at)).toBe(true);
  });
});

describe('toggleSavedMessageAction — saved rows', () => {
  beforeEach(() => {
    service = createFakeSupabase();
    session = createFakeSupabase({
      messages: [
        { id: 'm-1', org_id: 'org-1', channel_id: 'c-1', ...NOW_FIELDS },
        { id: 'm-other-org', org_id: 'org-2', channel_id: 'c-9', ...NOW_FIELDS },
        { id: 'm-not-member', org_id: 'org-1', channel_id: 'c-2', ...NOW_FIELDS },
      ],
      channel_members: [
        {
          id: 'cm-1',
          org_id: 'org-1',
          channel_id: 'c-1',
          profile_id: 'profile-1',
          ...NOW_FIELDS,
        },
      ],
    });
  });

  it('saves once per profile, unsaves softly, and saves again on the same row', async () => {
    await toggleSavedMessageAction({ orgId: 'org-1', messageId: 'm-1', isSaved: true });
    await toggleSavedMessageAction({ orgId: 'org-1', messageId: 'm-1', isSaved: true });
    expect(session.tables.message_saves).toEqual([
      expect.objectContaining({
        org_id: 'org-1',
        message_id: 'm-1',
        channel_id: 'c-1',
        profile_id: 'profile-1',
        deleted_at: null,
      }),
    ]);

    await toggleSavedMessageAction({ orgId: 'org-1', messageId: 'm-1', isSaved: false });
    expect(session.tables.message_saves![0]).toMatchObject({
      deleted_at: expect.any(String),
      deleted_by: 'profile-1',
    });

    await toggleSavedMessageAction({ orgId: 'org-1', messageId: 'm-1', isSaved: true });
    expect(session.tables.message_saves).toHaveLength(1);
    expect(session.tables.message_saves![0]?.deleted_at).toBeNull();
  });

  it('refuses a message in another org, or in a channel the profile is not in', async () => {
    await expect(
      toggleSavedMessageAction({
        orgId: 'org-1',
        messageId: 'm-other-org',
        isSaved: true,
      }),
    ).rejects.toThrow('Message not found');
    await expect(
      toggleSavedMessageAction({ orgId: 'org-1', messageId: 'missing', isSaved: true }),
    ).rejects.toThrow('Message not found');
    await expect(
      toggleSavedMessageAction({
        orgId: 'org-1',
        messageId: 'm-not-member',
        isSaved: true,
      }),
    ).rejects.toThrow('Unauthorized');
    expect(session.tables.message_saves ?? []).toEqual([]);
  });
});
