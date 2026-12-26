/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import {
  blockMemberAction,
  deleteMessageAction,
  editTextMessageAction,
  joinChannelAction,
  sendFilesMessageAction,
  sendTextMessageAction,
  toggleHiddenMessageAction,
  toggleSavedMessageAction,
} from './messages';

const apiPost = vi.fn();
const apiDelete = vi.fn();
const apiPatch = vi.fn();
const apiPut = vi.fn();
const resolveActiveProfileForAccountInOrg = vi.fn();
const buildMessageById = vi.fn(async () => ({
  ids: { id: 'message-1', orgId: 'org-1' },
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({
  requireAuthedUser: vi.fn(async () => ({ id: 'auth-user' })),
}));

vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountByAuthUserId: vi.fn(async () => ({
    data: { id: 'account-1', org_id: 'org-1' },
  })),
  getAccountByAuthUserIdInOrg: vi.fn(async () => ({
    data: { id: 'account-1', org_id: 'org-1', auth_user_id: 'auth-user' },
  })),
}));

vi.mock('@iconicedu/web/lib/profile/queries/profiles.query', () => ({
  getProfileByAccountId: vi.fn(async () => ({ data: { id: 'profile-1' } })),
  getProfilesByAccountId: vi.fn(async () => ({
    data: [{ id: 'profile-1', account_id: 'account-1', kind: 'guardian' }],
    error: null,
  })),
  getChildProfilesByAccountIds: vi.fn(async () => ({ data: [], error: null })),
}));
vi.mock('@iconicedu/web/lib/profile/queries/guardian.query', () => ({
  getGuardianFamilyLinks: vi.fn(async () => ({ data: [], error: null })),
}));
vi.mock('@iconicedu/web/lib/family-view/context', () => ({
  getFamilyViewCookieSelection: vi.fn(async () => null),
  clearFamilyViewCookie: vi.fn(async () => undefined),
}));
vi.mock('@iconicedu/web/lib/profile/queries/active-profile.query', () => ({
  resolveActiveProfileForAccountInOrg: (...args: unknown[]) =>
    resolveActiveProfileForAccountInOrg(...args),
}));

vi.mock('../../lib/api/http-client', async (importOriginal) => ({
  ApiHttpError: (await importOriginal<typeof import('../../lib/api/http-client')>())
    .ApiHttpError,
  createApiClient: vi.fn(() => ({
    post: (...args: unknown[]) => apiPost(...args),
    delete: (...args: unknown[]) => apiDelete(...args),
    patch: (...args: unknown[]) => apiPatch(...args),
    put: (...args: unknown[]) => apiPut(...args),
  })),
}));

vi.mock('@iconicedu/web/lib/messages/builders/message.builder', () => ({
  buildMessageById: (...args: unknown[]) => buildMessageById(...args),
}));

beforeEach(() => {
  apiPost.mockReset();
  apiDelete.mockReset();
  apiPatch.mockReset();
  apiPut.mockReset();
  resolveActiveProfileForAccountInOrg.mockReset();
  resolveActiveProfileForAccountInOrg.mockResolvedValue({
    profile: { id: 'profile-1', kind: 'guardian' },
    source: 'active_profile_id',
  });
});

async function useSession() {
  const { createSupabaseServerClient } =
    await import('@iconicedu/web/lib/supabase/server');
  const from = vi.fn();
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ from } as never);
  return from;
}

describe('toggleMessageReactionAction', () => {
  it('asks the API to toggle, as the acting account and profile', async () => {
    const from = await useSession();
    const { toggleMessageReactionAction } =
      await import('@iconicedu/web/app/actions/messages');
    await toggleMessageReactionAction({
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
    });

    // apps/api reads the account's own reaction and adds or removes it.
    expect(apiPost).toHaveBeenCalledExactlyOnceWith('/reactions/toggle', {
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
      accountId: 'account-1',
      profileId: 'profile-1',
    });
    expect(apiDelete).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it('refuses an empty emoji before calling the API', async () => {
    await useSession();
    const { toggleMessageReactionAction } =
      await import('@iconicedu/web/app/actions/messages');
    await expect(
      toggleMessageReactionAction({ orgId: 'org-1', messageId: 'message-1', emoji: ' ' }),
    ).rejects.toThrow('Emoji is required');
    expect(apiPost).not.toHaveBeenCalled();
  });
});

describe('deleteMessageAction', () => {
  it('asks the API to delete the message, as the acting profile', async () => {
    const from = await useSession();
    apiDelete.mockResolvedValueOnce({ success: true });

    await deleteMessageAction({ orgId: 'org-1', messageId: 'message-1' });

    // apps/api decides between the sender and `messages.moderate`, audits it,
    // and withdraws the message's activity.
    expect(apiDelete).toHaveBeenCalledWith('/messages/message-1', {
      orgId: 'org-1',
      profileId: 'profile-1',
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('passes a refusal on', async () => {
    await useSession();
    apiDelete.mockRejectedValueOnce(new Error('Moderate messages permission required'));
    await expect(
      deleteMessageAction({ orgId: 'org-1', messageId: 'message-1' }),
    ).rejects.toThrow('Moderate messages permission required');
  });
});

describe('toggleHiddenMessageAction', () => {
  it('asks the API to hide the message, as the acting profile', async () => {
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    const from = vi.fn();
    vi.mocked(createSupabaseServerClient).mockResolvedValue({ from } as never);

    await toggleHiddenMessageAction({
      orgId: 'org-1',
      messageId: 'message-1',
      isHidden: true,
    });

    expect(apiPatch).toHaveBeenCalledWith('/messages/message-1/hidden', {
      orgId: 'org-1',
      profileId: 'profile-1',
      isHidden: true,
    });
    expect(from).not.toHaveBeenCalled();
  });
});

describe('joinChannelAction', () => {
  it('asks the API to join, as the acting profile', async () => {
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    vi.mocked(createSupabaseServerClient).mockResolvedValue({} as never);
    apiPost.mockResolvedValue({});
    await joinChannelAction({ orgId: 'org-1', channelId: 'channel-1' });
    expect(apiPost).toHaveBeenCalledWith('/channels/channel-1/join', {
      orgId: 'org-1',
      profileId: 'profile-1',
    });
  });

  it('sends the agreement, and brings a refusal back in words', async () => {
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    vi.mocked(createSupabaseServerClient).mockResolvedValue({} as never);
    apiPost.mockRejectedValueOnce(
      new ApiHttpError(403, 'Agree to the community rules to take part.', {
        reason: 'agree_first',
      }),
    );
    await expect(
      joinChannelAction({ orgId: 'org-1', channelId: 'channel-1' }),
    ).resolves.toEqual({
      reason: 'agree_first',
      message: 'Agree to the community rules to take part.',
    });
    apiPost.mockResolvedValue({});
    await expect(
      joinChannelAction({
        orgId: 'org-1',
        channelId: 'channel-1',
        agreedToRules: true,
      }),
    ).resolves.toBeNull();
    expect(apiPost).toHaveBeenLastCalledWith('/channels/channel-1/join', {
      orgId: 'org-1',
      profileId: 'profile-1',
      agreedToRules: true,
    });
  });
});

describe('blockMemberAction', () => {
  it('blocks as the acting profile and says why it could not', async () => {
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    vi.mocked(createSupabaseServerClient).mockResolvedValue({} as never);
    apiPost.mockResolvedValueOnce({ blocked: true });
    await expect(
      blockMemberAction({ orgId: 'org-1', profileId: 'other' }),
    ).resolves.toEqual({ error: null });
    expect(apiPost).toHaveBeenLastCalledWith('/community/blocks', {
      orgId: 'org-1',
      profileId: 'profile-1',
      blockedProfileId: 'other',
    });
    apiPost.mockRejectedValueOnce(
      new ApiHttpError(403, 'Academy staff can’t be blocked.'),
    );
    await expect(
      blockMemberAction({ orgId: 'org-1', profileId: 'staff' }),
    ).resolves.toEqual({ error: 'Academy staff can’t be blocked.' });
    apiPost.mockRejectedValueOnce(new ApiHttpError(500, 'stack trace'));
    await expect(
      blockMemberAction({ orgId: 'org-1', profileId: 'other' }),
    ).resolves.toEqual({ error: 'Could not block them. Try again.' });
  });
});

describe('toggleSavedMessageAction', () => {
  it.each([true, false])(
    'asks the API to set saved=%s, as the acting profile',
    async (isSaved) => {
      const from = await useSession();
      await toggleSavedMessageAction({ orgId: 'org-1', messageId: 'message-1', isSaved });

      expect(apiPut).toHaveBeenCalledExactlyOnceWith('/messages/message-1/saved', {
        orgId: 'org-1',
        profileId: 'profile-1',
        isSaved,
      });
      expect(from).not.toHaveBeenCalled();
    },
  );

  it('passes a refusal on', async () => {
    await useSession();
    apiPut.mockRejectedValueOnce(new Error('Unauthorized'));
    await expect(
      toggleSavedMessageAction({ orgId: 'org-1', messageId: 'message-1', isSaved: true }),
    ).rejects.toThrow('Unauthorized');
  });
});

describe('send actions surface API refusals', () => {
  const originalApiUrl = process.env.API_URL;

  beforeEach(async () => {
    process.env.API_URL = 'http://127.0.0.1:3001';
    apiPost.mockReset();
    buildMessageById.mockReset();
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(() => ({})),
    });
  });

  afterEach(() => {
    if (originalApiUrl === undefined) delete process.env.API_URL;
    else process.env.API_URL = originalApiUrl;
  });

  const textInput = {
    orgId: 'org-1',
    channelId: 'channel-1',
    senderProfileId: 'profile-1',
    content: 'Private note',
    audience: { profileIds: ['student-1'] },
  };

  it('returns a 403 refusal with its message instead of throwing', async () => {
    const { ApiHttpError } = await import('../../lib/api/http-client');
    apiPost.mockRejectedValueOnce(
      new ApiHttpError(
        403,
        'Students can only be messaged privately together with a parent in this channel',
      ),
    );

    await expect(sendTextMessageAction(textInput as any)).resolves.toEqual({
      rejected: true,
      status: 403,
      message:
        'Students can only be messaged privately together with a parent in this channel',
      reason: null,
    });
    expect(buildMessageById).not.toHaveBeenCalled();
  });

  it.each([400, 500])('still throws for a %s error', async (status) => {
    const { ApiHttpError } = await import('../../lib/api/http-client');
    apiPost.mockRejectedValueOnce(new ApiHttpError(status, 'boom'));
    await expect(sendTextMessageAction(textInput as any)).rejects.toThrow('boom');
  });

  it('returns the refusal for file sends too', async () => {
    const { ApiHttpError } = await import('../../lib/api/http-client');
    apiPost.mockRejectedValueOnce(new ApiHttpError(403, 'Blocked'));
    await expect(
      sendFilesMessageAction({
        orgId: 'org-1',
        channelId: 'channel-1',
        senderProfileId: 'profile-1',
        assets: [{ name: 'a.pdf', storagePath: 'org-1/channel-1/files/profile-1/a.pdf' }],
      } as any),
    ).resolves.toMatchObject({ rejected: true, message: 'Blocked' });
  });
});

describe('editTextMessageAction', () => {
  function setUpSupabase() {
    return {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(() => ({})),
    };
  }

  beforeEach(() => {
    apiPatch.mockReset();
    buildMessageById.mockReset();
    buildMessageById.mockResolvedValue({ ids: { id: 'message-1', orgId: 'org-1' } });
  });

  it('routes the edit through the API (not a direct Supabase write) and returns the rebuilt VM', async () => {
    const supabase = setUpSupabase();
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const result = await editTextMessageAction({
      orgId: 'org-1',
      messageId: 'message-1',
      content: '  updated text  ',
    });

    // Trimmed client-side, otherwise passed straight through — the API
    // (resolveWritableProfile) does the real ownership/window/type
    // authorization, including family-link-authorized guardian edits that
    // a direct RLS-scoped Supabase write can't express.
    expect(apiPatch).toHaveBeenCalledWith('/messages/message-1/text', {
      orgId: 'org-1',
      messageId: 'message-1',
      content: 'updated text',
    });
    expect(supabase.from).not.toHaveBeenCalledWith('messages');
    expect(supabase.from).not.toHaveBeenCalledWith('message_text');
    expect(buildMessageById).toHaveBeenCalledWith(supabase, 'org-1', 'message-1', {
      accountId: 'account-1',
      profileId: 'profile-1',
    });
    expect(result).toEqual({ ids: { id: 'message-1', orgId: 'org-1' } });
  });

  it('passes mentions through for the API to sanitize', async () => {
    const supabase = setUpSupabase();
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const mentions = [{ profileId: 'profile-2', displayName: 'Alex', start: 0, end: 4 }];
    await editTextMessageAction({
      orgId: 'org-1',
      messageId: 'message-1',
      content: '@Alex hi',
      mentions,
    });

    expect(apiPatch).toHaveBeenCalledWith('/messages/message-1/text', {
      orgId: 'org-1',
      messageId: 'message-1',
      content: '@Alex hi',
      mentions,
    });
  });

  it('rejects empty content before calling the API', async () => {
    const supabase = setUpSupabase();
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    await expect(
      editTextMessageAction({ orgId: 'org-1', messageId: 'message-1', content: '   ' }),
    ).rejects.toThrow('Message text is required');
    expect(apiPatch).not.toHaveBeenCalled();
  });

  it('surfaces the API error message (e.g. ownership/window rejection) as-is', async () => {
    const supabase = setUpSupabase();
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);
    apiPatch.mockRejectedValueOnce(
      new Error('The edit window for this message has passed'),
    );

    await expect(
      editTextMessageAction({
        orgId: 'org-1',
        messageId: 'message-1',
        content: 'too late',
      }),
    ).rejects.toThrow('The edit window for this message has passed');
  });
});
