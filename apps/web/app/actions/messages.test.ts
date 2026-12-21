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

const publishActivityEvent = vi.fn();
const apiPost = vi.fn();
const apiDelete = vi.fn();
const apiPatch = vi.fn();
const resolveActiveProfileForAccountInOrg = vi.fn();
const buildMessageById = vi.fn(async () => ({
  ids: { id: 'message-1', orgId: 'org-1' },
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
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

vi.mock('@iconicedu/web/lib/activity-feed/publisher/activity-publisher', () => ({
  publishActivityEvent: (...args: unknown[]) => publishActivityEvent(...args),
}));
vi.mock('../../lib/api/http-client', async (importOriginal) => ({
  ApiHttpError: (await importOriginal<typeof import('../../lib/api/http-client')>())
    .ApiHttpError,
  createApiClient: vi.fn(() => ({
    post: (...args: unknown[]) => apiPost(...args),
    delete: (...args: unknown[]) => apiDelete(...args),
    patch: (...args: unknown[]) => apiPatch(...args),
  })),
}));

vi.mock('@iconicedu/web/lib/messages/builders/message.builder', () => ({
  buildMessageById: (...args: unknown[]) => buildMessageById(...args),
}));

beforeEach(() => {
  apiPost.mockReset();
  apiDelete.mockReset();
  apiPatch.mockReset();
  resolveActiveProfileForAccountInOrg.mockReset();
  resolveActiveProfileForAccountInOrg.mockResolvedValue({
    profile: { id: 'profile-1', kind: 'guardian' },
    source: 'active_profile_id',
  });
});

describe('toggleMessageReactionAction', () => {
  beforeEach(() => {
    apiPost.mockReset();
    apiDelete.mockReset();
    publishActivityEvent.mockReset();
  });

  it('adds a reaction via the API when none exists', async () => {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(),
    };
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const makeSelectChain = (response: { data: any }) => {
      const chain: any = {};
      chain.eq = vi.fn(() => chain);
      chain.is = vi.fn(() => chain);
      chain.maybeSingle = vi.fn(async () => response);
      return chain;
    };

    const selectReaction = vi.fn().mockReturnValue(makeSelectChain({ data: null }));

    supabase.from.mockImplementation((table: string) => {
      if (table === 'message_reactions') {
        return { select: selectReaction };
      }
      return {};
    });

    const { toggleMessageReactionAction } =
      await import('@iconicedu/web/app/actions/messages');
    await toggleMessageReactionAction({
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
    });

    expect(apiPost).toHaveBeenCalledWith('/reactions', {
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
      accountId: 'account-1',
      profileId: 'profile-1',
    });
    expect(apiDelete).not.toHaveBeenCalled();
  });

  it('removes a reaction via the API when it already exists', async () => {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(),
    };
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const makeSelectChain = (response: { data: any }) => {
      const chain: any = {};
      chain.eq = vi.fn(() => chain);
      chain.is = vi.fn(() => chain);
      chain.maybeSingle = vi.fn(async () => response);
      return chain;
    };

    const selectReaction = vi
      .fn()
      .mockReturnValue(makeSelectChain({ data: { id: 'reaction-1' } }));

    supabase.from.mockImplementation((table: string) => {
      if (table === 'message_reactions') {
        return { select: selectReaction };
      }
      return {};
    });

    const { toggleMessageReactionAction } =
      await import('@iconicedu/web/app/actions/messages');
    await toggleMessageReactionAction({
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
    });

    expect(apiDelete).toHaveBeenCalledWith('/reactions', {
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
      accountId: 'account-1',
      profileId: 'profile-1',
    });
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('delegates direct-message reaction adds to the API instead of publishing locally', async () => {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(),
    };
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const makeSelectChain = (response: { data: any }) => {
      const chain: any = {};
      chain.eq = vi.fn(() => chain);
      chain.is = vi.fn(() => chain);
      chain.maybeSingle = vi.fn(async () => response);
      chain.returns = vi.fn(async () => response);
      return chain;
    };

    const selectReaction = vi.fn().mockReturnValue(makeSelectChain({ data: null }));

    supabase.from.mockImplementation((table: string) => {
      if (table === 'message_reactions') return { select: selectReaction };
      return {};
    });

    const { toggleMessageReactionAction } =
      await import('@iconicedu/web/app/actions/messages');
    await toggleMessageReactionAction({
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
    });

    expect(apiPost).toHaveBeenCalledWith(
      '/reactions',
      expect.objectContaining({
        orgId: 'org-1',
        messageId: 'message-1',
        emoji: '👍',
        accountId: 'account-1',
        profileId: 'profile-1',
      }),
    );
    expect(publishActivityEvent).not.toHaveBeenCalled();
  });

  it('delegates channel reaction adds to the API instead of publishing locally', async () => {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(),
    };
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const makeSelectChain = (response: { data: any }) => {
      const chain: any = {};
      chain.eq = vi.fn(() => chain);
      chain.is = vi.fn(() => chain);
      chain.maybeSingle = vi.fn(async () => response);
      return chain;
    };

    const selectReaction = vi.fn().mockReturnValue(makeSelectChain({ data: null }));

    supabase.from.mockImplementation((table: string) => {
      if (table === 'message_reactions') return { select: selectReaction };
      return {};
    });

    const { toggleMessageReactionAction } =
      await import('@iconicedu/web/app/actions/messages');
    await toggleMessageReactionAction({
      orgId: 'org-1',
      messageId: 'message-1',
      emoji: '👍',
    });

    expect(apiPost).toHaveBeenCalledWith(
      '/reactions',
      expect.objectContaining({
        orgId: 'org-1',
        messageId: 'message-1',
        emoji: '👍',
        accountId: 'account-1',
        profileId: 'profile-1',
      }),
    );
    expect(publishActivityEvent).not.toHaveBeenCalled();
  });
});

describe('deleteMessageAction', () => {
  function deleteFixtures() {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(() => ({})),
    };
    const updateMessage = vi.fn();
    const activityEventSelectChain: any = {};
    activityEventSelectChain.eq = vi.fn(() => activityEventSelectChain);
    activityEventSelectChain.contains = vi.fn(() => activityEventSelectChain);
    activityEventSelectChain.is = vi.fn(() => activityEventSelectChain);
    activityEventSelectChain.returns = vi.fn(async () => ({ data: [], error: null }));
    const serviceSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'messages') return { update: updateMessage };
        if (table === 'activity_events')
          return { select: () => activityEventSelectChain };
        return {};
      }),
    };
    return { supabase, serviceSupabase, updateMessage, activityEventSelectChain };
  }

  async function useFixtures(fixtures: ReturnType<typeof deleteFixtures>) {
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    const { createSupabaseServiceClient } =
      await import('@iconicedu/web/lib/supabase/service');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(fixtures.supabase);
    (
      createSupabaseServiceClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(fixtures.serviceSupabase);
  }

  it('asks the API to delete the message, as the acting profile', async () => {
    const fixtures = deleteFixtures();
    await useFixtures(fixtures);
    apiDelete.mockResolvedValueOnce({ success: true });

    await deleteMessageAction({ orgId: 'org-1', messageId: 'message-1' });

    // apps/api decides between the sender and `messages.moderate`, and audits it.
    expect(apiDelete).toHaveBeenCalledWith('/messages/message-1', {
      orgId: 'org-1',
      profileId: 'profile-1',
    });
    expect(fixtures.updateMessage).not.toHaveBeenCalled();
    expect(fixtures.activityEventSelectChain.contains).toHaveBeenCalledWith(
      'object_ref',
      { kind: 'message', id: 'message-1' },
    );
  });

  it('leaves the activity feed alone when the API refuses', async () => {
    const fixtures = deleteFixtures();
    await useFixtures(fixtures);
    apiDelete.mockRejectedValueOnce(new Error('Moderate messages permission required'));

    await expect(
      deleteMessageAction({ orgId: 'org-1', messageId: 'message-1' }),
    ).rejects.toThrow('Moderate messages permission required');
    expect(fixtures.serviceSupabase.from).not.toHaveBeenCalledWith('activity_events');
  });

  it('recalls related activity events/items and updates affected groups', async () => {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(),
    };
    const serviceSupabase = {
      from: vi.fn(),
    };
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    const { createSupabaseServiceClient } =
      await import('@iconicedu/web/lib/supabase/service');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);
    (
      createSupabaseServiceClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(serviceSupabase);

    const messageSelectChain: any = {};
    messageSelectChain.eq = vi.fn(() => messageSelectChain);
    messageSelectChain.maybeSingle = vi.fn(async () => ({
      data: { id: 'message-1', org_id: 'org-1', sender_profile_id: 'profile-1' },
    }));

    supabase.from.mockImplementation((table: string) => {
      if (table === 'messages') {
        return { select: () => messageSelectChain };
      }
      return {};
    });

    const deleteMessageChain: any = {};
    deleteMessageChain.eq = vi.fn(() => deleteMessageChain);
    deleteMessageChain.is = vi.fn(async () => ({ error: null }));
    const updateMessage = vi.fn(() => deleteMessageChain);

    const activityEventSelectChain: any = {};
    activityEventSelectChain.eq = vi.fn(() => activityEventSelectChain);
    activityEventSelectChain.contains = vi.fn(() => activityEventSelectChain);
    activityEventSelectChain.is = vi.fn(() => activityEventSelectChain);
    activityEventSelectChain.returns = vi.fn(async () => ({
      data: [{ id: 'event-1' }, { id: 'event-2' }],
      error: null,
    }));

    const activityEventsUpdateChain: any = {};
    activityEventsUpdateChain.eq = vi.fn(() => activityEventsUpdateChain);
    activityEventsUpdateChain.in = vi.fn(() => activityEventsUpdateChain);
    activityEventsUpdateChain.is = vi.fn(async () => ({ error: null }));
    const updateActivityEvents = vi.fn(() => activityEventsUpdateChain);

    const feedItemsSelectChain: any = {};
    feedItemsSelectChain.eq = vi.fn(() => feedItemsSelectChain);
    feedItemsSelectChain.in = vi.fn(() => feedItemsSelectChain);
    feedItemsSelectChain.is = vi.fn(() => feedItemsSelectChain);
    feedItemsSelectChain.returns = vi.fn(async () => ({
      data: [{ id: 'leaf-1' }, { id: 'leaf-2' }],
      error: null,
    }));

    const feedItemsDeleteChain: any = {};
    feedItemsDeleteChain.eq = vi.fn(() => feedItemsDeleteChain);
    feedItemsDeleteChain.in = vi.fn(() => feedItemsDeleteChain);
    feedItemsDeleteChain.is = vi.fn(async () => ({ error: null }));
    const updateFeedItems = vi.fn(() => feedItemsDeleteChain);

    serviceSupabase.from.mockImplementation((table: string) => {
      if (table === 'messages') {
        return { update: updateMessage };
      }
      if (table === 'activity_events') {
        return { select: () => activityEventSelectChain, update: updateActivityEvents };
      }
      if (table === 'activity_feed_items') {
        return {
          select: () => feedItemsSelectChain,
          update: updateFeedItems,
        };
      }
      return {};
    });

    await deleteMessageAction({ orgId: 'org-1', messageId: 'message-1' });

    expect(updateActivityEvents).toHaveBeenCalled();
    expect(updateFeedItems).toHaveBeenCalled();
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
  it('upserts a per-profile saved message row', async () => {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(),
    };
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const messageSelectChain: any = {};
    messageSelectChain.eq = vi.fn(() => messageSelectChain);
    messageSelectChain.is = vi.fn(() => messageSelectChain);
    messageSelectChain.maybeSingle = vi.fn(async () => ({
      data: { id: 'message-1', org_id: 'org-1', channel_id: 'channel-1' },
    }));

    const memberSelectChain: any = {};
    memberSelectChain.eq = vi.fn(() => memberSelectChain);
    memberSelectChain.is = vi.fn(() => memberSelectChain);
    memberSelectChain.maybeSingle = vi.fn(async () => ({ data: { id: 'member-1' } }));

    const upsertSave = vi.fn(async () => ({ error: null }));

    supabase.from.mockImplementation((table: string) => {
      if (table === 'messages') {
        return { select: () => messageSelectChain };
      }
      if (table === 'channel_members') {
        return { select: () => memberSelectChain };
      }
      if (table === 'message_saves') {
        return { upsert: upsertSave };
      }
      return {};
    });

    await toggleSavedMessageAction({
      orgId: 'org-1',
      messageId: 'message-1',
      isSaved: true,
    });

    expect(upsertSave).toHaveBeenCalledWith(
      expect.objectContaining({
        org_id: 'org-1',
        message_id: 'message-1',
        channel_id: 'channel-1',
        profile_id: 'profile-1',
        deleted_at: null,
      }),
      expect.objectContaining({
        onConflict: 'org_id,message_id,profile_id',
      }),
    );
  });

  it('soft deletes the saved message row when unsaving', async () => {
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'auth-user' } } })) },
      from: vi.fn(),
    };
    const { createSupabaseServerClient } =
      await import('@iconicedu/web/lib/supabase/server');
    (
      createSupabaseServerClient as unknown as { mockReturnValue: (value: any) => void }
    ).mockReturnValue(supabase);

    const messageSelectChain: any = {};
    messageSelectChain.eq = vi.fn(() => messageSelectChain);
    messageSelectChain.is = vi.fn(() => messageSelectChain);
    messageSelectChain.maybeSingle = vi.fn(async () => ({
      data: { id: 'message-1', org_id: 'org-1', channel_id: 'channel-1' },
    }));

    const memberSelectChain: any = {};
    memberSelectChain.eq = vi.fn(() => memberSelectChain);
    memberSelectChain.is = vi.fn(() => memberSelectChain);
    memberSelectChain.maybeSingle = vi.fn(async () => ({ data: { id: 'member-1' } }));

    const unsaveChain: any = {};
    unsaveChain.eq = vi.fn(() => unsaveChain);
    unsaveChain.is = vi.fn(async () => ({ error: null }));
    const updateSave = vi.fn(() => unsaveChain);

    supabase.from.mockImplementation((table: string) => {
      if (table === 'messages') {
        return { select: () => messageSelectChain };
      }
      if (table === 'channel_members') {
        return { select: () => memberSelectChain };
      }
      if (table === 'message_saves') {
        return { update: updateSave };
      }
      return {};
    });

    await toggleSavedMessageAction({
      orgId: 'org-1',
      messageId: 'message-1',
      isSaved: false,
    });

    expect(updateSave).toHaveBeenCalledWith(
      expect.objectContaining({
        deleted_at: expect.any(String),
        deleted_by: 'profile-1',
      }),
    );
    expect(unsaveChain.eq).toHaveBeenCalledWith('org_id', 'org-1');
    expect(unsaveChain.eq).toHaveBeenCalledWith('message_id', 'message-1');
    expect(unsaveChain.eq).toHaveBeenCalledWith('profile_id', 'profile-1');
    expect(unsaveChain.is).toHaveBeenCalledWith('deleted_at', null);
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
