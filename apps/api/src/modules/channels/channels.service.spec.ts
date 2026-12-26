import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ChannelsService } from './channels.service';
import { ThreadsService } from '@iconicedu/api/modules/threads/threads.service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

/** A thenable, chainable stand-in for a directly-awaited (no .maybeSingle()) query. */
function makeThenableChain(result: { data: unknown; error: null }) {
  const chain: Record<string, unknown> = {};
  ['select', 'eq', 'in', 'is', 'not', 'order', 'limit'].forEach((method) => {
    chain[method] = jest.fn(() => chain);
  });
  (chain as { then: (...args: unknown[]) => Promise<unknown> }).then = (
    resolve,
    reject,
  ) => Promise.resolve(result).then(resolve as never, reject as never);
  return chain;
}

// ─── Supabase client mocks ────────────────────────────────────────────────────

const mockRpc = jest.fn();
const mockMaybeSingle = jest.fn();

// Build a fluent chain that returns `mockMaybeSingle` at the leaf.
function makeChain() {
  const chain: Record<string, jest.Mock> = {};
  const methods = [
    'from',
    'select',
    'eq',
    'in',
    'is',
    'order',
    'limit',
    'insert',
    'update',
  ];
  for (const m of methods) {
    chain[m] = jest.fn().mockReturnValue(chain);
  }
  chain['maybeSingle'] = mockMaybeSingle;
  return chain;
}

const sessionChain = makeChain();
const serviceChain = makeChain();

const mockAuthGetUser = jest.fn();
const mockSessionClient = {
  ...sessionChain,
  auth: { getUser: mockAuthGetUser },
};
const mockServiceClient = {
  ...serviceChain,
  rpc: mockRpc,
};

jest.mock('@iconicedu/api/lib/org/member-policies', () => ({
  loadOrgMemberPolicies: jest.fn(async () => ({
    ...jest.requireActual('@iconicedu/shared-types').DEFAULT_ORG_MEMBER_POLICIES,
    updatedAt: null,
  })),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(() => mockSessionClient),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(() => mockServiceClient),
}));
const mockRequireAdminAccount = jest.fn();
jest.mock('@iconicedu/api/lib/auth/require-admin-account', () => ({
  requireAdminAccount: (...args: unknown[]) => mockRequireAdminAccount(...args),
}));
const mockLifecycleRun = jest.fn();

// ─── Helpers ─────────────────────────────────────────────────────────────────

const BASE_INPUT = {
  orgId: 'org-1',
  accountId: 'child-acct-1',
  profileId: 'child-profile-1',
  channelId: 'channel-1',
};

function makeService() {
  return new ChannelsService(new ThreadsService(), {
    run: mockLifecycleRun,
  } as never);
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ChannelsService.getChannelMembers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const sessionMethods = [
      'from',
      'select',
      'eq',
      'in',
      'is',
      'order',
      'limit',
      'insert',
    ];
    for (const m of sessionMethods) {
      (mockSessionClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockSessionClient,
      );
    }
    const serviceMethods = [
      'from',
      'select',
      'eq',
      'in',
      'is',
      'order',
      'limit',
      'insert',
    ];
    for (const m of serviceMethods) {
      (mockServiceClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockServiceClient,
      );
    }
    mockServiceClient.rpc.mockReturnValue(mockServiceClient);
  });

  it('returns classroom participants for staff observers who are not members', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({ data: { learning_space_id: 'space-1' }, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({
        data: { account_id: 'staff-account-1', kind: 'staff' },
        error: null,
      });

    mockServiceClient.order.mockResolvedValueOnce({ data: [], error: null });
    mockServiceClient.is
      .mockReturnValueOnce(mockServiceClient)
      .mockReturnValueOnce(mockServiceClient)
      .mockReturnValueOnce(mockServiceClient)
      .mockResolvedValueOnce({
        data: [
          {
            profile_id: 'educator-profile-1',
            profile: {
              account_id: 'educator-account-1',
              display_name: 'Tutor Jane',
              first_name: null,
              last_name: null,
              avatar_url: 'https://example.test/jane.png',
              avatar_seed: 'jane-seed',
              kind: 'educator',
              bio: null,
              timezone: 'America/New_York',
              ui_theme_key: 'teal',
            },
          },
          {
            profile_id: 'student-profile-1',
            profile: {
              account_id: 'student-account-1',
              display_name: 'Avery Student',
              first_name: null,
              last_name: null,
              avatar_seed: 'avery-seed',
              kind: 'child',
              bio: null,
              timezone: null,
              ui_theme_key: 'coral',
            },
          },
        ],
        error: null,
      });

    const svc = makeService();
    const result = await svc.getChannelMembers('staff-token', {
      orgId: BASE_INPUT.orgId,
      channelId: BASE_INPUT.channelId,
      profileId: 'staff-profile-1',
    });

    expect(result.map((member) => member.name)).toEqual(['Avery Student', 'Tutor Jane']);
    expect(result[0]).toMatchObject({
      id: 'student-profile-1',
      role: 'child',
      themeKey: 'coral',
      avatarUrl: null,
    });
    expect(result[1]).toMatchObject({ avatarUrl: 'https://example.test/jane.png' });
    expect(mockServiceClient.from).toHaveBeenCalledWith('learning_space_participants');
  });
});

describe('ChannelsService.ensureDirectMessageChannel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Answers a refused case never asked for must not reach the next test.
    mockMaybeSingle.mockReset();
    mockServiceClient.limit.mockReset();
    mockRpc.mockReset();
    const sessionMethods = [
      'from',
      'select',
      'eq',
      'in',
      'is',
      'order',
      'limit',
      'insert',
    ];
    for (const m of sessionMethods) {
      (mockSessionClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockSessionClient,
      );
    }
    const serviceMethods = [
      'from',
      'select',
      'eq',
      'in',
      'is',
      'order',
      'limit',
      'insert',
      'update',
    ];
    for (const m of serviceMethods) {
      (mockServiceClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockServiceClient,
      );
    }
    // Nobody's posting is paused; every other function says yes.
    mockRpc.mockImplementation(async (name: string) => ({
      data: name !== 'is_posting_restricted',
      error: null,
    }));
  });

  it('loads the target profile through the service client when creating a DM', async () => {
    const svc = makeService();
    mockAuthGetUser.mockResolvedValueOnce({
      data: { user: { id: 'staff-auth-user-1' } },
      error: null,
    });

    mockMaybeSingle
      .mockResolvedValueOnce({
        data: {
          id: 'staff-profile-1',
          org_id: 'org-1',
          account_id: 'staff-account-1',
          kind: 'staff',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'student-profile-1',
          org_id: 'org-1',
          account_id: 'student-account-1',
          display_name: 'Avery Student',
          first_name: null,
          last_name: null,
          avatar_url: null,
          avatar_seed: 'avery-seed',
          timezone: 'America/New_York',
          city: null,
          country_code: null,
          country_name: null,
          kind: 'child',
          ui_theme_key: 'coral',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'staff-account-1' },
        error: null,
      });
    mockServiceClient.limit
      .mockResolvedValueOnce({ data: [], error: null }) // neither has blocked the other
      .mockResolvedValueOnce({ data: [{ id: 'link-1' }] });
    mockServiceClient.insert
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: null });

    const result = await svc.ensureDirectMessageChannel('staff-token', {
      orgId: 'org-1',
      profileId: 'staff-profile-1',
      otherProfileId: 'student-profile-1',
    });

    expect(result).toMatchObject({
      topic: 'Avery Student',
      avatarSeed: 'avery-seed',
      avatarRole: 'child',
      avatarThemeKey: 'coral',
    });
    expect(mockServiceClient.from).toHaveBeenCalledWith('profiles');
    expect(mockServiceClient.insert).toHaveBeenCalledTimes(2);
  });

  it('allows a linked guardian to create a DM from the active child profile', async () => {
    const svc = makeService();
    mockAuthGetUser.mockResolvedValueOnce({
      data: { user: { id: 'guardian-auth-user-1' } },
      error: null,
    });

    mockMaybeSingle
      .mockResolvedValueOnce({
        data: {
          id: 'student-profile-1',
          org_id: 'org-1',
          account_id: 'student-account-1',
          kind: 'child',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'educator-profile-1',
          org_id: 'org-1',
          display_name: 'Ms Barbara',
          first_name: null,
          last_name: null,
          avatar_url: null,
          avatar_seed: 'barbara-seed',
          timezone: 'America/New_York',
          city: null,
          country_code: null,
          country_name: null,
          kind: 'educator',
          ui_theme_key: 'teal',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'guardian-account-1' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'family-link-1' },
        error: null,
      });
    mockRpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: ['educator-profile-1'], error: null });
    // The organization's rules (defaults), then the student's linked guardian.
    mockServiceClient.limit.mockResolvedValueOnce({ data: [{ id: 'link-1' }] });
    mockServiceClient.insert
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: null });

    const result = await svc.ensureDirectMessageChannel('guardian-token', {
      orgId: 'org-1',
      profileId: 'student-profile-1',
      otherProfileId: 'educator-profile-1',
    });

    expect(result).toMatchObject({
      topic: 'Ms Barbara',
      avatarSeed: 'barbara-seed',
      avatarRole: 'educator',
    });
    expect(mockServiceClient.from).toHaveBeenCalledWith('family_links');
    expect(mockServiceClient.insert).toHaveBeenCalledTimes(2);
  });

  it('finds an existing DM through the authorized service-client path', async () => {
    const svc = makeService();
    mockAuthGetUser.mockResolvedValueOnce({
      data: { user: { id: 'guardian-auth-user-1' } },
      error: null,
    });

    mockMaybeSingle
      .mockResolvedValueOnce({
        data: {
          id: 'student-profile-1',
          org_id: 'org-1',
          account_id: 'student-account-1',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'educator-profile-1',
          org_id: 'org-1',
          display_name: 'Ms Barbara',
          first_name: null,
          last_name: null,
          avatar_url: null,
          avatar_seed: 'barbara-seed',
          timezone: 'America/New_York',
          city: null,
          country_code: null,
          country_name: null,
          kind: 'educator',
          ui_theme_key: 'teal',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'guardian-account-1' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'family-link-1' },
        error: null,
      });
    let isCallCount = 0;
    mockServiceClient.is.mockImplementation(() => {
      isCallCount += 1;
      if (isCallCount === 5 || isCallCount === 6) {
        return Promise.resolve({
          data: [{ channel_id: 'dm-channel-1' }],
          error: null,
        });
      }
      return mockServiceClient;
    });
    mockServiceClient.limit.mockResolvedValueOnce({
      data: [{ id: 'dm-channel-1', updated_at: '2026-06-29T00:00:00.000Z' }],
      error: null,
    });

    const result = await svc.ensureDirectMessageChannel('guardian-token', {
      orgId: 'org-1',
      profileId: 'student-profile-1',
      otherProfileId: 'educator-profile-1',
    });

    expect(result).toMatchObject({
      channelId: 'dm-channel-1',
      topic: 'Ms Barbara',
    });
    expect(mockServiceClient.insert).not.toHaveBeenCalled();
  });

  it('does not create a tutor DM when no active class connects the pair', async () => {
    const svc = makeService();
    mockAuthGetUser.mockResolvedValueOnce({
      data: { user: { id: 'student-auth-user-1' } },
      error: null,
    });
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: {
          id: 'student-profile-1',
          org_id: 'org-1',
          account_id: 'student-account-1',
          kind: 'child',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'educator-profile-1', org_id: 'org-1', kind: 'educator' },
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: 'student-account-1' }, error: null });
    mockRpc.mockResolvedValueOnce({ data: false, error: null });

    const result = await svc.ensureDirectMessageChannel('student-token', {
      orgId: 'org-1',
      profileId: 'student-profile-1',
      otherProfileId: 'educator-profile-1',
    });

    expect(result).toBeNull();
    expect(mockRpc).toHaveBeenCalledWith('tutor_contact_has_active_class', {
      p_org_id: 'org-1',
      p_educator_profile_id: 'educator-profile-1',
      p_contact_profile_id: 'student-profile-1',
    });
    expect(mockServiceClient.insert).not.toHaveBeenCalled();
  });

  it('does not apply the class check to staff DMs', async () => {
    const svc = makeService();
    mockAuthGetUser.mockResolvedValueOnce({
      data: { user: { id: 'staff-auth-user-1' } },
      error: null,
    });
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: {
          id: 'staff-profile-1',
          org_id: 'org-1',
          account_id: 'staff-account-1',
          kind: 'staff',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'student-profile-1',
          org_id: 'org-1',
          account_id: 'student-account-1',
          kind: 'child',
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: 'staff-account-1' }, error: null });
    mockServiceClient.limit
      .mockResolvedValueOnce({ data: [], error: null }) // neither has blocked the other
      .mockResolvedValueOnce({ data: [{ id: 'link-1' }] });
    mockServiceClient.insert
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: null });

    await svc.ensureDirectMessageChannel('staff-token', {
      orgId: 'org-1',
      profileId: 'staff-profile-1',
      otherProfileId: 'student-profile-1',
    });

    expect(mockRpc).not.toHaveBeenCalledWith(
      'tutor_contact_has_active_class',
      expect.anything(),
    );
    expect(mockRpc).toHaveBeenCalledWith(
      'take_rate_limit',
      expect.objectContaining({ p_action: 'conversation.start.staff' }),
    );
    expect(mockServiceClient.insert).toHaveBeenCalledTimes(2);
  });

  it('reopens a tutor DM that was archived with its class once the pair is connected again', async () => {
    const svc = makeService();
    mockAuthGetUser.mockResolvedValueOnce({
      data: { user: { id: 'student-auth-user-1' } },
      error: null,
    });
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: {
          id: 'student-profile-1',
          org_id: 'org-1',
          account_id: 'student-account-1',
          kind: 'child',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'educator-profile-1', org_id: 'org-1', kind: 'educator' },
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: 'student-account-1' }, error: null });
    let isCallCount = 0;
    mockServiceClient.is.mockImplementation(() => {
      isCallCount += 1;
      if (isCallCount === 4 || isCallCount === 5) {
        return Promise.resolve({ data: [{ channel_id: 'dm-channel-1' }], error: null });
      }
      return mockServiceClient;
    });
    mockServiceClient.limit.mockResolvedValueOnce({
      data: [
        { id: 'dm-channel-1', status: 'archived', updated_at: '2026-11-13T00:00:00Z' },
      ],
      error: null,
    });
    mockRpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: true, error: null });

    const result = await svc.ensureDirectMessageChannel('student-token', {
      orgId: 'org-1',
      profileId: 'student-profile-1',
      otherProfileId: 'educator-profile-1',
    });

    expect(result).toMatchObject({ channelId: 'dm-channel-1' });
    expect(mockRpc).toHaveBeenCalledWith('reopen_class_lifecycle_dm', {
      p_org_id: 'org-1',
      p_channel_id: 'dm-channel-1',
      p_actor_profile_id: 'student-profile-1',
    });
    expect(mockServiceClient.update).not.toHaveBeenCalled();
    expect(mockServiceClient.insert).not.toHaveBeenCalled();
  });

  it('keeps a hand-archived tutor DM archived and returns it as read-only history', async () => {
    const svc = makeService();
    mockAuthGetUser.mockResolvedValueOnce({
      data: { user: { id: 'student-auth-user-1' } },
      error: null,
    });
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: {
          id: 'student-profile-1',
          org_id: 'org-1',
          account_id: 'student-account-1',
          kind: 'child',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'educator-profile-1', org_id: 'org-1', kind: 'educator' },
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: 'student-account-1' }, error: null });
    let isCallCount = 0;
    mockServiceClient.is.mockImplementation(() => {
      isCallCount += 1;
      if (isCallCount === 4 || isCallCount === 5) {
        return Promise.resolve({ data: [{ channel_id: 'dm-channel-1' }], error: null });
      }
      return mockServiceClient;
    });
    mockServiceClient.limit.mockResolvedValueOnce({
      data: [
        { id: 'dm-channel-1', status: 'archived', updated_at: '2026-11-13T00:00:00Z' },
      ],
      error: null,
    });
    mockRpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null });

    const result = await svc.ensureDirectMessageChannel('student-token', {
      orgId: 'org-1',
      profileId: 'student-profile-1',
      otherProfileId: 'educator-profile-1',
    });

    expect(result).toMatchObject({ channelId: 'dm-channel-1' });
    expect(mockRpc).toHaveBeenCalledWith('reopen_class_lifecycle_dm', {
      p_org_id: 'org-1',
      p_channel_id: 'dm-channel-1',
      p_actor_profile_id: 'student-profile-1',
    });
    expect(mockServiceClient.update).not.toHaveBeenCalled();
    expect(mockServiceClient.insert).not.toHaveBeenCalled();
  });
});

describe('ChannelsService.markRead', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Reset every chain method to return the chain itself by default.
    const sessionMethods = ['from', 'select', 'eq', 'in', 'is', 'order', 'limit'];
    for (const m of sessionMethods) {
      (mockSessionClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockSessionClient,
      );
    }
    const serviceMethods = ['from', 'select', 'eq', 'in', 'is', 'order', 'limit'];
    for (const m of serviceMethods) {
      (mockServiceClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockServiceClient,
      );
    }
    mockServiceClient.rpc.mockReturnValue(mockServiceClient);
  });

  describe('direct member (own profile, session can see membership)', () => {
    it('calls recompute_unread_for_account_channel and returns unreadCount', async () => {
      // Session membership found → skip guardian path.
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null }) // membership
        .mockResolvedValueOnce({ data: { id: 'msg-1' }, error: null }); // latest message

      mockRpc.mockResolvedValueOnce({ data: 2, error: null });

      const svc = makeService();
      const result = await svc.markRead('token', BASE_INPUT);

      expect(result).toEqual({ unreadCount: 2 });
      expect(mockRpc).toHaveBeenCalledWith(
        'recompute_unread_for_account_channel',
        expect.objectContaining({
          p_account_id: BASE_INPUT.accountId,
          p_channel_id: BASE_INPUT.channelId,
        }),
      );
    });
  });

  describe('guardian acting as child (session RLS blocks membership)', () => {
    beforeEach(() => {
      mockAuthGetUser.mockResolvedValue({
        data: { user: { id: 'guardian-auth-uid' } },
        error: null,
      });
    });

    it('resolves family link and calls recompute_unread_for_account_channel', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: null, error: null }) // session membership → null (RLS)
        .mockResolvedValueOnce({ data: { id: 'guardian-acct-1' }, error: null }) // guardian account
        .mockResolvedValueOnce({ data: { account_id: 'child-acct-1' }, error: null }) // child profile
        .mockResolvedValueOnce({ data: { id: 'family-link-1' }, error: null }) // family_links
        .mockResolvedValueOnce({ data: { id: 'svc-member-1' }, error: null }) // service membership
        .mockResolvedValueOnce({ data: { id: 'msg-99' }, error: null }); // latest message

      mockRpc.mockResolvedValueOnce({ data: 0, error: null });

      const svc = makeService();
      const result = await svc.markRead('guardian-token', BASE_INPUT);

      expect(result).toEqual({ unreadCount: 0 });
      expect(mockRpc).toHaveBeenCalledWith(
        'recompute_unread_for_account_channel',
        expect.objectContaining({
          p_account_id: 'child-acct-1',
          p_actor_profile_id: 'child-profile-1',
        }),
      );
    });

    it('returns { unreadCount: 0 } when family link is absent (unauthorized caller)', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: null, error: null }) // session membership → null
        .mockResolvedValueOnce({ data: { id: 'some-acct' }, error: null }) // guardian account
        .mockResolvedValueOnce({ data: { account_id: 'child-acct-1' }, error: null }) // child profile
        .mockResolvedValueOnce({ data: null, error: null }); // family_links → not found

      const svc = makeService();
      const result = await svc.markRead('unknown-token', BASE_INPUT);

      expect(result).toEqual({ unreadCount: 0 });
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('returns { unreadCount: 0 } when auth.getUser() fails', async () => {
      mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null }); // membership → null
      mockAuthGetUser.mockResolvedValueOnce({
        data: null,
        error: new Error('auth error'),
      });

      const svc = makeService();
      const result = await svc.markRead('bad-token', BASE_INPUT);

      expect(result).toEqual({ unreadCount: 0 });
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('returns { unreadCount: 0 } when child is not actually in the channel', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: { id: 'guardian-acct-1' }, error: null })
        .mockResolvedValueOnce({ data: { account_id: 'child-acct-1' }, error: null })
        .mockResolvedValueOnce({ data: { id: 'family-link-1' }, error: null })
        .mockResolvedValueOnce({ data: null, error: null }); // service membership → not found

      const svc = makeService();
      const result = await svc.markRead('guardian-token', BASE_INPUT);

      expect(result).toEqual({ unreadCount: 0 });
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('throws InternalServerErrorException when membership lookup returns an error', async () => {
      mockMaybeSingle.mockResolvedValueOnce({
        data: null,
        error: { message: 'db error' },
      });

      const svc = makeService();
      await expect(svc.markRead('token', BASE_INPUT)).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('throws InternalServerErrorException when RPC fails', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null })
        .mockResolvedValueOnce({ data: { id: 'msg-1' }, error: null });

      mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'rpc error' } });

      const svc = makeService();
      await expect(svc.markRead('token', BASE_INPUT)).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('no messages in channel', () => {
    it('returns { unreadCount: 0 } without calling RPC', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null }) // membership
        .mockResolvedValueOnce({ data: null, error: null }); // latest message → none

      const svc = makeService();
      const result = await svc.markRead('token', BASE_INPUT);

      expect(result).toEqual({ unreadCount: 0 });
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });
});

describe('ChannelsService.markUnread', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const methods = ['from', 'select', 'eq', 'in', 'is', 'order', 'limit'];
    for (const m of methods) {
      (mockSessionClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockSessionClient,
      );
      (mockServiceClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockServiceClient,
      );
    }
    mockServiceClient.rpc.mockReturnValue(mockServiceClient);
  });

  describe('direct member (own profile, session can see membership)', () => {
    it('derives the account id from the authenticated profile, ignoring a mismatched client-supplied accountId', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null }) // membership
        .mockResolvedValueOnce({ data: { account_id: 'real-acct-1' }, error: null }); // profile lookup

      mockRpc.mockResolvedValueOnce({ data: null, error: null });

      const svc = makeService();
      const result = await svc.markUnread('token', {
        ...BASE_INPUT,
        accountId: 'attacker-supplied-acct-id',
      });

      expect(result).toEqual({ success: true });
      expect(mockRpc).toHaveBeenCalledWith(
        'mark_channel_unread',
        expect.objectContaining({
          p_account_id: 'real-acct-1',
          p_actor_profile_id: BASE_INPUT.profileId,
        }),
      );
    });

    it('passes a fromMessageId through as the RPC anchor once verified to belong to this channel', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null }) // membership
        .mockResolvedValueOnce({ data: { account_id: 'real-acct-1' }, error: null }) // profile lookup
        .mockResolvedValueOnce({ data: { id: 'message-1' }, error: null }); // anchor message lookup

      mockRpc.mockResolvedValueOnce({ data: null, error: null });

      const svc = makeService();
      await svc.markUnread('token', {
        ...BASE_INPUT,
        fromMessageId: 'message-1',
      });

      expect(mockRpc).toHaveBeenCalledWith(
        'mark_channel_unread',
        expect.objectContaining({ p_from_message_id: 'message-1' }),
      );
    });

    it('drops a fromMessageId that does not belong to this org/channel rather than trusting it', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null }) // membership
        .mockResolvedValueOnce({ data: { account_id: 'real-acct-1' }, error: null }) // profile lookup
        .mockResolvedValueOnce({ data: null, error: null }); // anchor message lookup → not found

      mockRpc.mockResolvedValueOnce({ data: null, error: null });

      const svc = makeService();
      await svc.markUnread('token', {
        ...BASE_INPUT,
        fromMessageId: 'message-from-another-channel',
      });

      expect(mockRpc).toHaveBeenCalledWith(
        'mark_channel_unread',
        expect.objectContaining({ p_from_message_id: null }),
      );
    });
  });

  describe('guardian acting as child (session RLS blocks membership)', () => {
    beforeEach(() => {
      mockAuthGetUser.mockResolvedValue({
        data: { user: { id: 'guardian-auth-uid' } },
        error: null,
      });
    });

    it('resolves the child account id via family_links, ignoring a mismatched client-supplied accountId', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: null, error: null }) // session membership → null (RLS)
        .mockResolvedValueOnce({ data: { id: 'guardian-acct-1' }, error: null }) // guardian account
        .mockResolvedValueOnce({ data: { account_id: 'child-acct-1' }, error: null }) // child profile
        .mockResolvedValueOnce({ data: { id: 'family-link-1' }, error: null }) // family_links
        .mockResolvedValueOnce({ data: { id: 'svc-member-1' }, error: null }); // service membership

      mockRpc.mockResolvedValueOnce({ data: null, error: null });

      const svc = makeService();
      await svc.markUnread('guardian-token', {
        ...BASE_INPUT,
        accountId: 'attacker-supplied-acct-id',
      });

      expect(mockRpc).toHaveBeenCalledWith(
        'mark_channel_unread',
        expect.objectContaining({
          p_account_id: 'child-acct-1',
          p_actor_profile_id: 'child-profile-1',
        }),
      );
    });
  });

  describe('error handling', () => {
    it('throws ForbiddenException when the profile has no resolvable account', async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null }) // membership
        .mockResolvedValueOnce({ data: null, error: null }); // profile lookup → not found

      const svc = makeService();
      await expect(svc.markUnread('token', BASE_INPUT)).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });
});

describe('ChannelsService.markReadState', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const sessionMethods = ['from', 'select', 'eq', 'in', 'is', 'order', 'limit'];
    for (const m of sessionMethods) {
      (mockSessionClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockSessionClient,
      );
    }
    const serviceMethods = ['from', 'select', 'eq', 'in', 'is', 'order', 'limit'];
    for (const m of serviceMethods) {
      (mockServiceClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockServiceClient,
      );
    }
    mockServiceClient.rpc.mockReturnValue(mockServiceClient);
  });

  it('uses the channel unread recompute path when threadId is absent', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({ data: { id: 'member-1' }, error: null })
      .mockResolvedValueOnce({ data: { id: 'msg-1' }, error: null });
    mockRpc.mockResolvedValueOnce({ data: 0, error: null });

    const svc = makeService();
    const result = await svc.markReadState('token', {
      ...BASE_INPUT,
      lastReadMessageId: 'msg-1',
    });

    expect(result).toEqual({ unreadCount: 0 });
    expect(mockRpc).toHaveBeenCalledWith(
      'recompute_unread_for_account_channel',
      expect.objectContaining({
        p_channel_id: BASE_INPUT.channelId,
        p_last_read_message_id: 'msg-1',
      }),
    );
  });

  it('uses the thread unread recompute path when threadId is present', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({ data: { id: 'thread-1' }, error: null })
      .mockResolvedValueOnce({ data: { id: 'participant-1' }, error: null })
      .mockResolvedValueOnce({ data: { id: 'reply-1' }, error: null });
    mockRpc.mockResolvedValueOnce({ data: 0, error: null });

    const svc = makeService();
    const result = await svc.markReadState('token', {
      ...BASE_INPUT,
      threadId: 'thread-1',
      lastReadMessageId: 'reply-1',
    });

    expect(result).toEqual({ unreadCount: 0 });
    expect(mockRpc).toHaveBeenCalledWith(
      'recompute_unread_for_account_thread',
      expect.objectContaining({
        p_channel_id: BASE_INPUT.channelId,
        p_thread_id: 'thread-1',
        p_last_read_message_id: 'reply-1',
      }),
    );
  });
});

describe('ChannelsService.getDirectMessages', () => {
  it('returns is_manually_unread from channel_read_state, not just unread_count', async () => {
    const membersChain = makeThenableChain({
      data: [
        {
          channel_id: 'channel-1',
          profile_id: 'other-profile',
          profile: {
            id: 'other-profile',
            account_id: 'other-account',
            display_name: 'Other Person',
            first_name: null,
            last_name: null,
            avatar_url: null,
            avatar_seed: null,
            timezone: null,
            city: null,
            country_code: null,
            country_name: null,
            kind: 'guardian',
            ui_theme_key: null,
          },
        },
      ],
      error: null,
    });
    const channelsChain = makeThenableChain({
      data: [
        {
          id: 'channel-1',
          org_id: 'org-1',
          topic: 'Test DM',
          description: null,
          kind: 'dm',
          updated_at: '2026-01-01T00:00:00.000Z',
          ui_defaults: null,
        },
      ],
      error: null,
    });
    const readStateChain = makeThenableChain({
      data: [{ channel_id: 'channel-1', unread_count: 0, manually_marked_unread: true }],
      error: null,
    });
    const threadReadStateChain = makeThenableChain({ data: [], error: null });

    let readStateCallCount = 0;
    const customClient = {
      from: jest.fn((table: string) => {
        if (table === 'channel_members') return membersChain;
        if (table === 'channels') return channelsChain;
        if (table === 'channel_read_state') {
          readStateCallCount += 1;
          return readStateCallCount === 1 ? readStateChain : threadReadStateChain;
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    (createSupabaseSessionClient as jest.Mock).mockReturnValueOnce(customClient);

    const svc = makeService();
    const result = await svc.getDirectMessages('token', {
      orgId: 'org-1',
      profileId: 'my-profile',
      accountId: 'my-account',
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'channel-1',
      unread_count: 0,
      is_manually_unread: true,
    });
  });

  function makeDmClient(channelStatus: string) {
    const channelsChain = makeThenableChain({
      data: [
        {
          id: 'channel-1',
          org_id: 'org-1',
          topic: 'Tutor DM',
          description: null,
          kind: 'dm',
          status: channelStatus,
          updated_at: '2026-01-01T00:00:00.000Z',
          ui_defaults: null,
        },
      ],
      error: null,
    });
    const membersChain = makeThenableChain({
      data: [{ channel_id: 'channel-1', profile_id: 'my-profile', profile: null }],
      error: null,
    });
    const emptyChain = makeThenableChain({ data: [], error: null });
    const client = {
      from: jest.fn((table: string) => {
        if (table === 'channel_members') return membersChain;
        if (table === 'channels') return channelsChain;
        if (table === 'channel_read_state') return emptyChain;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };
    return { client, channelsChain };
  }

  it('lists active DMs only', async () => {
    const { client, channelsChain } = makeDmClient('active');
    (createSupabaseSessionClient as jest.Mock).mockReturnValueOnce(client);

    await makeService().getDirectMessages('token', {
      orgId: 'org-1',
      profileId: 'my-profile',
      accountId: 'my-account',
    });

    expect(channelsChain.in).toHaveBeenCalledWith('status', ['active']);
  });

  it('opens an archived DM by id as read-only history', async () => {
    const { client, channelsChain } = makeDmClient('archived');
    (createSupabaseSessionClient as jest.Mock).mockReturnValueOnce(client);

    const result = await makeService().getDirectMessageChannelMeta('token', {
      orgId: 'org-1',
      profileId: 'my-profile',
      accountId: 'my-account',
      channelId: 'channel-1',
    });

    expect(channelsChain.in).toHaveBeenCalledWith('status', ['active', 'archived']);
    expect(result).toMatchObject({ id: 'channel-1', is_archived: true });
  });
});

describe('ChannelsService.archiveChannel', () => {
  const ORG_ID = '11111111-1111-4111-8111-111111111111';
  const CHANNEL_ID = '22222222-2222-4222-8222-222222222222';
  const SPACE_ID = '33333333-3333-4333-8333-333333333333';

  beforeEach(() => {
    jest.clearAllMocks();
    for (const m of ['from', 'select', 'eq', 'is', 'update']) {
      (mockServiceClient as Record<string, jest.Mock>)[m].mockReturnValue(
        mockServiceClient,
      );
    }
    mockRequireAdminAccount.mockResolvedValue({ accountId: 'staff-account-1' });
  });

  it('rejects callers without an owner/admin/staff role before touching the channel', async () => {
    mockRequireAdminAccount.mockRejectedValueOnce(new ForbiddenException('Forbidden'));

    await expect(
      makeService().archiveChannel('auth-user-1', {
        orgId: ORG_ID,
        channelId: CHANNEL_ID,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockRequireAdminAccount).toHaveBeenCalledWith(
      'auth-user-1',
      ORG_ID,
      'channels.archive',
    );
    expect(mockServiceClient.update).not.toHaveBeenCalled();
  });

  it('rejects malformed ids', async () => {
    await expect(
      makeService().archiveChannel('auth-user-1', {
        orgId: 'org',
        channelId: CHANNEL_ID,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mockRequireAdminAccount).not.toHaveBeenCalled();
  });

  it('returns 404 for a channel outside the org', async () => {
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null });

    await expect(
      makeService().archiveChannel('auth-user-1', {
        orgId: ORG_ID,
        channelId: CHANNEL_ID,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('runs the full class archive cascade for a class channel', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: { id: CHANNEL_ID, kind: 'channel', status: 'active' },
        error: null,
      })
      .mockResolvedValueOnce({ data: { learning_space_id: SPACE_ID }, error: null });
    mockLifecycleRun.mockResolvedValueOnce({ changed: true });

    await expect(
      makeService().archiveChannel('auth-user-1', {
        orgId: ORG_ID,
        channelId: CHANNEL_ID,
      }),
    ).resolves.toEqual({ archived: true });
    expect(mockLifecycleRun).toHaveBeenCalledWith('archive', 'auth-user-1', {
      orgId: ORG_ID,
      learningSpaceId: SPACE_ID,
    });
    expect(mockServiceClient.update).not.toHaveBeenCalled();
  });

  it('archives a DM as read-only history', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: { id: CHANNEL_ID, kind: 'dm', status: 'active' },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null });

    await expect(
      makeService().archiveChannel('auth-user-1', {
        orgId: ORG_ID,
        channelId: CHANNEL_ID,
      }),
    ).resolves.toEqual({ archived: true });
    expect(mockServiceClient.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'archived', archived_at: expect.any(String) }),
    );
    expect(mockLifecycleRun).not.toHaveBeenCalled();
  });

  it('refuses org-wide channels such as support', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: { id: CHANNEL_ID, kind: 'channel', status: 'active' },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null });

    await expect(
      makeService().archiveChannel('auth-user-1', {
        orgId: ORG_ID,
        channelId: CHANNEL_ID,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mockServiceClient.update).not.toHaveBeenCalled();
  });
});
