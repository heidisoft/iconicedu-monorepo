import {
  canAnswerSupport,
  MAX_THREAD_PAGE_SIZE,
  MessagesService,
  normalizeThreadPageSize,
  resolveChannelWriteAccessForMessage,
} from '@iconicedu/api/modules/messages/messages.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { ForbiddenException } from '@nestjs/common';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

const mockResolveAccountAccess = jest.fn();
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  ...jest.requireActual('@iconicedu/api/lib/auth/org-access'),
  resolveAccountAccess: (...args: unknown[]) => mockResolveAccountAccess(...args),
}));

type ResolveThreadContextInput = {
  accessToken: string;
  orgId: string;
  channelId: string;
  currentProfile: {
    id: string;
    org_id: string;
    account_id: string;
    display_name: string | null;
    first_name: string | null;
    last_name: string | null;
    avatar_url: string | null;
    avatar_seed: string | null;
    kind: string | null;
  };
  requestedThreadId?: string | null;
  threadParentId?: string | null;
  now: string;
};

type ResolveThreadContextResult = {
  threadId: string | null;
  threadCreated: boolean;
};

type ResolveThreadContextService = {
  resolveThreadContext: (
    input: ResolveThreadContextInput,
  ) => Promise<ResolveThreadContextResult>;
};

function makeChain<T>(result: { data: T; error: null }) {
  const chain = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    is: jest.fn(() => chain),
    maybeSingle: jest.fn(async () => result),
  };
  return chain;
}

function makeAccessChain<T>(result: { data: T; error: null }) {
  const chain = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    in: jest.fn(() => chain),
    is: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    maybeSingle: jest.fn(async () => result),
  };
  return chain;
}

function makeInsertChain<T>(result: { data: T; error: null }) {
  const chain = {
    insert: jest.fn(() => chain),
    select: jest.fn(() => chain),
    single: jest.fn(async () => result),
  };
  return chain;
}

function makeUpdateChain(result: { error: null }) {
  const chain = {
    update: jest.fn(() => chain),
    eq: jest.fn(async () => result),
  };
  return chain;
}

describe('MessagesService.resolveThreadContext', () => {
  const createSupabaseServiceClientMock = jest.mocked(createSupabaseServiceClient);
  const createSupabaseSessionClientMock = jest.mocked(createSupabaseSessionClient);
  const input: ResolveThreadContextInput = {
    accessToken: 'session-token',
    orgId: 'org-1',
    channelId: 'channel-1',
    currentProfile: {
      id: 'sender-profile-1',
      org_id: 'org-1',
      account_id: 'account-1',
      display_name: 'Sender',
      first_name: null,
      last_name: null,
      avatar_url: null,
      avatar_seed: null,
      kind: 'student',
    },
    requestedThreadId: 'client-thread-1',
    threadParentId: 'parent-message-1',
    now: '2030-01-01T00:00:00.000Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function callResolveThreadContext(overrides?: Partial<ResolveThreadContextInput>) {
    return (
      new MessagesService() as unknown as ResolveThreadContextService
    ).resolveThreadContext({
      ...input,
      ...overrides,
    });
  }

  it('creates a server thread when the requested thread id does not exist', async () => {
    const parentMessageChain = makeChain({
      data: {
        id: 'parent-message-1',
        org_id: 'org-1',
        channel_id: 'channel-1',
        sender_profile_id: 'parent-profile-1',
        thread_id: null,
        type: 'text',
      },
      error: null,
    });
    const parentPayloadChain = makeChain({
      data: { payload: { text: 'Parent text' } },
      error: null,
    });
    const parentProfileChain = makeChain({
      data: {
        display_name: 'Parent',
        first_name: null,
        last_name: null,
      },
      error: null,
    });
    const requestedThreadChain = makeChain({ data: null, error: null });
    const threadInsertChain = makeInsertChain({
      data: { id: 'server-thread-1' },
      error: null,
    });
    const parentUpdateChain = makeUpdateChain({ error: null });
    const participantUpsert = jest.fn(async () => ({ error: null }));

    createSupabaseSessionClientMock.mockReturnValue({
      from: jest.fn((table: string) => {
        if (table === 'messages') return parentMessageChain;
        if (table === 'message_text') return parentPayloadChain;
        if (table === 'profiles') return parentProfileChain;
        throw new Error(`Unexpected session table ${table}`);
      }),
    } as never);
    createSupabaseServiceClientMock.mockReturnValue({
      from: jest.fn((table: string) => {
        if (table === 'threads') {
          return requestedThreadChain.maybeSingle.mock.calls.length === 0
            ? requestedThreadChain
            : threadInsertChain;
        }
        if (table === 'messages') return parentUpdateChain;
        if (table === 'thread_participants') {
          return { upsert: participantUpsert };
        }
        throw new Error(`Unexpected service table ${table}`);
      }),
    } as never);

    const result = await callResolveThreadContext();

    expect(result).toEqual({ threadId: 'server-thread-1', threadCreated: true });
    expect(participantUpsert).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          thread_id: 'server-thread-1',
          profile_id: 'parent-profile-1',
        }),
        expect.objectContaining({
          thread_id: 'server-thread-1',
          profile_id: 'sender-profile-1',
        }),
      ]),
      { onConflict: 'org_id,thread_id,profile_id' },
    );
  });

  it('uses a requested thread only when it belongs to the same parent message', async () => {
    const parentMessageChain = makeChain({
      data: {
        id: 'parent-message-1',
        org_id: 'org-1',
        channel_id: 'channel-1',
        sender_profile_id: 'parent-profile-1',
        thread_id: null,
        type: 'text',
      },
      error: null,
    });
    const requestedThreadChain = makeChain({
      data: {
        id: 'client-thread-1',
        org_id: 'org-1',
        channel_id: 'channel-1',
        parent_message_id: 'parent-message-1',
      },
      error: null,
    });
    const participantUpsert = jest.fn(async () => ({ error: null }));

    createSupabaseSessionClientMock.mockReturnValue({
      from: jest.fn((table: string) => {
        if (table === 'messages') return parentMessageChain;
        throw new Error(`Unexpected session table ${table}`);
      }),
    } as never);
    createSupabaseServiceClientMock.mockReturnValue({
      from: jest.fn((table: string) => {
        if (table === 'threads') return requestedThreadChain;
        if (table === 'thread_participants') {
          return { upsert: participantUpsert };
        }
        throw new Error(`Unexpected service table ${table}`);
      }),
    } as never);

    const result = await callResolveThreadContext();

    expect(result).toEqual({ threadId: 'client-thread-1', threadCreated: false });
    expect(requestedThreadChain.eq).toHaveBeenCalledWith(
      'parent_message_id',
      'parent-message-1',
    );
    expect(participantUpsert).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          thread_id: 'client-thread-1',
          profile_id: 'parent-profile-1',
        }),
        expect.objectContaining({
          thread_id: 'client-thread-1',
          profile_id: 'sender-profile-1',
        }),
      ]),
      { onConflict: 'org_id,thread_id,profile_id' },
    );
  });
});

describe('resolveChannelWriteAccessForMessage', () => {
  function makeSupabase(input: { membership?: { id: string } | null; status?: string }) {
    const channelChain = makeAccessChain({
      data: { status: input.status ?? 'active', deleted_at: null },
      error: null,
    });
    const membershipChain = makeAccessChain({
      data: input.membership ?? null,
      error: null,
    });
    return {
      chains: { membershipChain },
      supabase: {
        from: jest.fn((table: string) => {
          if (table === 'channel_members') return membershipChain;
          if (table === 'channels') return channelChain;
          throw new Error(`Unexpected table ${table}`);
        }),
      },
    };
  }

  const baseInput = {
    orgId: 'org-1',
    channelId: 'channel-1',
    accountId: 'account-1',
    profileId: 'profile-1',
  };
  const classroom = {
    scope: { kind: 'learning_space' as const, learningSpaceId: 'space-1' },
    channelRouteKind: 'space' as const,
    channelPurpose: 'learning-space',
    channelVisibility: 'private' as const,
  };

  beforeEach(() => {
    mockResolveAccountAccess.mockReset();
    mockResolveAccountAccess.mockResolvedValue({ permissions: [] });
  });

  it('lets someone who can post without joining post in a classroom, without joining', async () => {
    mockResolveAccountAccess.mockResolvedValue({ permissions: ['messages.post'] });
    const { supabase, chains } = makeSupabase({ membership: null });

    const result = await resolveChannelWriteAccessForMessage({
      serviceSupabase: supabase as never,
      activityContext: classroom as never,
      ...baseInput,
    });

    expect(result).toEqual({ shouldEnsureMembership: false });
    expect(chains.membershipChain.eq).toHaveBeenCalledWith('profile_id', 'profile-1');
    expect(mockResolveAccountAccess).toHaveBeenCalledWith(supabase, 'org-1', {
      id: 'account-1',
    });
  });

  it('keeps support-channel posting behavior membership-seeding eligible', async () => {
    const { supabase } = makeSupabase({ membership: null });

    const result = await resolveChannelWriteAccessForMessage({
      serviceSupabase: supabase as never,
      activityContext: {
        scope: { kind: 'channel', channelId: 'support-channel-1' },
        channelRouteKind: 'channel',
        channelPurpose: 'support',
        channelVisibility: 'private',
      },
      ...baseInput,
    });

    expect(result).toEqual({ shouldEnsureMembership: true });
    expect(mockResolveAccountAccess).not.toHaveBeenCalled();
  });

  it('refuses members of an archived conversation', async () => {
    const { supabase } = makeSupabase({ membership: { id: 'm-1' }, status: 'archived' });
    await expect(
      resolveChannelWriteAccessForMessage({
        serviceSupabase: supabase as never,
        activityContext: classroom as never,
        ...baseInput,
      }),
    ).rejects.toThrow('archived');
  });

  it('rejects a private classroom post from a non-member who can’t post without joining', async () => {
    // An admin role whose organization took the permission away, for example.
    const { supabase } = makeSupabase({ membership: null });

    await expect(
      resolveChannelWriteAccessForMessage({
        serviceSupabase: supabase as never,
        activityContext: classroom as never,
        ...baseInput,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

type ResolveReplyReferenceService = {
  resolveReplyReference: (input: {
    serviceSupabase: unknown;
    orgId: string;
    channelId: string;
    replyToMessageId: string;
    currentProfileId: string;
  }) => Promise<{
    messageId: string;
    senderId: string;
    senderName: string;
    snippet: string;
    type: string;
  } | null>;
};

describe('MessagesService.resolveReplyReference', () => {
  function callResolveReplyReference(
    serviceSupabase: unknown,
    overrides?: Partial<{
      orgId: string;
      channelId: string;
      replyToMessageId: string;
      currentProfileId: string;
    }>,
  ) {
    return (
      new MessagesService() as unknown as ResolveReplyReferenceService
    ).resolveReplyReference({
      serviceSupabase,
      orgId: 'org-1',
      channelId: 'channel-1',
      replyToMessageId: 'target-message-1',
      currentProfileId: 'reader-profile-1',
      ...overrides,
    });
  }

  function makeServiceSupabase(messageRow: unknown) {
    const messageChain = makeChain({ data: messageRow, error: null });
    const payloadChain = makeChain({
      data: { payload: { text: 'Target text' } },
      error: null,
    });
    const profileChain = makeChain({
      data: { display_name: 'Target Sender', first_name: null, last_name: null },
      error: null,
    });
    return {
      from: jest.fn((table: string) => {
        if (table === 'messages') return messageChain;
        if (table === 'message_text') return payloadChain;
        if (table === 'profiles') return profileChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    };
  }

  it('returns the snapshot for a visibility_type "all" target', async () => {
    const serviceSupabase = makeServiceSupabase({
      id: 'target-message-1',
      sender_profile_id: 'sender-1',
      type: 'text',
      deleted_at: null,
      visibility_type: 'all',
      visibility_user_ids: null,
    });

    const result = await callResolveReplyReference(serviceSupabase);

    expect(result).toEqual({
      messageId: 'target-message-1',
      senderId: 'sender-1',
      senderName: 'Target Sender',
      snippet: 'Target text',
      type: 'text',
    });
  });

  it('returns null when the reader is not in the specific-users visibility audience', async () => {
    const serviceSupabase = makeServiceSupabase({
      id: 'target-message-1',
      sender_profile_id: 'sender-1',
      type: 'text',
      deleted_at: null,
      visibility_type: 'specific-users',
      visibility_user_ids: ['someone-else-profile', 'staff-profile-1'],
    });

    const result = await callResolveReplyReference(serviceSupabase, {
      currentProfileId: 'reader-profile-1',
    });

    expect(result).toBeNull();
  });

  it('returns the snapshot when the reader is in the specific-users visibility audience', async () => {
    const serviceSupabase = makeServiceSupabase({
      id: 'target-message-1',
      sender_profile_id: 'sender-1',
      type: 'text',
      deleted_at: null,
      visibility_type: 'specific-users',
      visibility_user_ids: ['reader-profile-1', 'staff-profile-1'],
    });

    const result = await callResolveReplyReference(serviceSupabase, {
      currentProfileId: 'reader-profile-1',
    });

    expect(result?.messageId).toBe('target-message-1');
  });
});

describe('MessagesService.getThreadMessages paging', () => {
  type QueryResult = { data: unknown[] | null; error: null };

  function makeThreadQuery(result: QueryResult) {
    const calls: Array<[string, unknown[]]> = [];
    const chain: Record<string, unknown> = {};
    const record =
      (name: string, terminal = false) =>
      (...args: unknown[]) => {
        calls.push([name, args]);
        return terminal ? Promise.resolve(result) : chain;
      };
    for (const name of ['select', 'eq', 'neq', 'is', 'lt']) chain[name] = record(name);
    chain.limit = record('limit', true);
    // `order` ends the chain when not paging, otherwise `limit` does.
    chain.order = (...args: unknown[]) => {
      calls.push(['order', args]);
      const next = Object.assign(Promise.resolve(result), chain);
      return next;
    };
    return { chain, calls };
  }

  function row(id: string, createdAt: string) {
    return {
      id,
      org_id: 'org-1',
      channel_id: 'channel-1',
      sender_profile_id: 'profile-1',
      visibility_type: 'all',
      visibility_user_ids: null,
      type: 'text',
      created_at: createdAt,
      updated_at: createdAt,
      thread_parent_id: 'parent-1',
      is_edited: false,
      edited_at: null,
      sender: {
        id: 'profile-1',
        display_name: 'Sender',
        first_name: null,
        last_name: null,
        avatar_url: null,
        avatar_seed: 'seed',
        kind: 'educator',
        timezone: null,
        ui_theme_key: null,
      },
    };
  }

  function makeService(query: ReturnType<typeof makeThreadQuery>) {
    (createSupabaseSessionClient as jest.Mock).mockReturnValue({
      from: jest.fn(() => query.chain),
    });
    const service = new MessagesService();
    const internals = service as unknown as {
      loadPayloads: () => Promise<Map<string, unknown>>;
      loadReactions: () => Promise<Map<string, unknown>>;
    };
    jest.spyOn(internals, 'loadPayloads').mockResolvedValue(new Map());
    jest.spyOn(internals, 'loadReactions').mockResolvedValue(new Map());
    return service;
  }

  const baseInput = {
    accessToken: 'token',
    orgId: 'org-1',
    channelId: 'channel-1',
    threadId: 'thread-1',
    parentMessageId: 'parent-1',
    profileId: '',
    accountId: 'acc-1',
  };

  it('returns the newest page older than the cursor, oldest first', async () => {
    // The database returns newest first when paging.
    const query = makeThreadQuery({
      data: [row('r3', '2025-01-03T00:00:00Z'), row('r2', '2025-01-02T00:00:00Z')],
      error: null,
    });
    const service = makeService(query);

    const replies = await service.getThreadMessages({
      ...baseInput,
      limit: 2,
      before: '2025-01-04T00:00:00Z',
    });

    expect(replies.map((reply) => reply.ids.id)).toEqual(['r2', 'r3']);
    expect(query.calls).toEqual(
      expect.arrayContaining([
        ['lt', ['created_at', '2025-01-04T00:00:00Z']],
        ['order', ['created_at', { ascending: false }]],
        ['limit', [2]],
      ]),
    );
  });

  it('keeps returning the whole thread oldest first when no limit is given', async () => {
    const query = makeThreadQuery({
      data: [row('r1', '2025-01-01T00:00:00Z'), row('r2', '2025-01-02T00:00:00Z')],
      error: null,
    });
    const service = makeService(query);

    const replies = await service.getThreadMessages(baseInput);

    expect(replies.map((reply) => reply.ids.id)).toEqual(['r1', 'r2']);
    expect(query.calls).toContainEqual(['order', ['created_at', { ascending: true }]]);
    expect(query.calls.some(([name]) => name === 'limit')).toBe(false);
  });
});

describe('normalizeThreadPageSize', () => {
  it('clamps requested page sizes and treats missing values as unpaged', () => {
    expect(normalizeThreadPageSize(undefined)).toBeUndefined();
    expect(normalizeThreadPageSize(Number.NaN)).toBeUndefined();
    expect(normalizeThreadPageSize(0)).toBe(1);
    expect(normalizeThreadPageSize(15.7)).toBe(15);
    expect(normalizeThreadPageSize(500)).toBe(MAX_THREAD_PAGE_SIZE);
  });
});

describe('canAnswerSupport', () => {
  it('follows the support.answer permission, not the role', async () => {
    const supabase = {} as never;
    mockResolveAccountAccess.mockResolvedValueOnce({ permissions: ['support.answer'] });
    await expect(
      canAnswerSupport({ supabase, orgId: 'org-1', accountId: 'account-1' }),
    ).resolves.toBe(true);
    expect(mockResolveAccountAccess).toHaveBeenLastCalledWith(supabase, 'org-1', {
      id: 'account-1',
    });

    // An admin, whose default set doesn't answer support.
    mockResolveAccountAccess.mockResolvedValueOnce({
      roles: ['admin'],
      permissions: ['messages.post', 'messages.moderate'],
    });
    await expect(
      canAnswerSupport({ supabase, orgId: 'org-1', accountId: 'account-1' }),
    ).resolves.toBe(false);
  });
});
