import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { setMessageSaved } from './message-saves';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * Ported from apps/web `app/actions/messages.stored.test.ts` (ADR-038 phase 2):
 * what message_saves holds after saving and unsaving.
 */
const NOW_FIELDS = { deleted_at: null };
let session: FakeSupabase;

beforeEach(() => {
  // Who the caller is, and the profile they act as.
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(
    createFakeSupabase({
      accounts: [
        {
          id: 'account-1',
          org_id: 'org-1',
          auth_user_id: 'auth-user',
          status: 'active',
          ...NOW_FIELDS,
        },
      ],
      profiles: [
        { id: 'profile-1', org_id: 'org-1', account_id: 'account-1', ...NOW_FIELDS },
        { id: 'stranger', org_id: 'org-1', account_id: 'account-9', ...NOW_FIELDS },
      ],
      family_links: [],
    }),
  );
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
  (createSupabaseSessionClient as jest.Mock).mockReturnValue(session);
});

const save = (messageId: string, isSaved: boolean, profileId = 'profile-1') =>
  setMessageSaved('auth-user', 'token', messageId, {
    orgId: 'org-1',
    profileId,
    isSaved,
  });

it('saves once per profile, unsaves softly, and saves again on the same row', async () => {
  await save('m-1', true);
  await save('m-1', true);
  expect(session.tables.message_saves).toEqual([
    expect.objectContaining({
      org_id: 'org-1',
      message_id: 'm-1',
      channel_id: 'c-1',
      profile_id: 'profile-1',
      deleted_at: null,
    }),
  ]);

  await save('m-1', false);
  expect(session.tables.message_saves![0]).toMatchObject({
    deleted_at: expect.any(String),
    deleted_by: 'profile-1',
  });

  await save('m-1', true);
  expect(session.tables.message_saves).toHaveLength(1);
  expect(session.tables.message_saves![0]?.deleted_at).toBeNull();
});

it('refuses a message in another org, or in a channel the profile is not in', async () => {
  await expect(save('m-other-org', true)).rejects.toThrow('Message not found');
  await expect(save('missing', true)).rejects.toThrow('Message not found');
  await expect(save('m-not-member', true)).rejects.toThrow('Unauthorized');
  expect(session.tables.message_saves ?? []).toEqual([]);
});

it('refuses to save as a profile the caller may not act as', async () => {
  await expect(save('m-1', true, 'stranger')).rejects.toThrow(
    'Sender profile is not available to this account',
  );
  expect(session.tables.message_saves ?? []).toEqual([]);
});

it('needs isSaved to be true or false', async () => {
  await expect(
    setMessageSaved('auth-user', 'token', 'm-1', {
      orgId: 'org-1',
      profileId: 'profile-1',
      isSaved: 'yes' as unknown as boolean,
    }),
  ).rejects.toThrow('isSaved is required');
});
