/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSidebarContext } from '@iconicedu/web/lib/sidebar/loadSidebarContext';

// The signed-in person's view comes from apps/api (ADR-038 phase 4b).
const getSidebarUser = vi.fn();
const buildChannelsSidebarProjection = vi.fn();
const getLatestMessagesByChannelId = vi.fn();
const getChannelReadStatesByAccountIds = vi.fn();
const getThreadReadStatesByAccountIds = vi.fn();
const getAccountsByAuthUserId = vi.fn();
const getOrgsByIds = vi.fn();

vi.mock('@iconicedu/web/lib/channels/builders/channel-sidebar.builder', () => ({
  buildChannelsSidebarProjection: (...args: unknown[]) =>
    buildChannelsSidebarProjection(...args),
  getLatestMessagesByChannelId: (...args: unknown[]) =>
    getLatestMessagesByChannelId(...args),
  withLatestMessagePreview: (channel: unknown) => channel,
}));

vi.mock('@iconicedu/web/lib/channels/queries/channels.query', () => ({
  getChannelReadStatesByAccountIds: (...args: unknown[]) =>
    getChannelReadStatesByAccountIds(...args),
}));

vi.mock('@iconicedu/web/lib/messages/queries/messages.query', () => ({
  getThreadReadStatesByAccountIds: (...args: unknown[]) =>
    getThreadReadStatesByAccountIds(...args),
}));

vi.mock('@iconicedu/web/lib/onboarding/determineOnboardingStep', () => ({
  determineOnboardingStep: () => null,
}));

vi.mock('@iconicedu/web/lib/api/onboarding-status', () => ({
  getProfileOnboardingStatus: vi.fn(async () => null),
  saveProfileOnboardingStatus: vi.fn(async () => null),
}));

vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountById: vi.fn(async () => ({ data: { id: 'account-1', org_id: 'org-1' } })),
  getAccountsByAuthUserId: (...args: unknown[]) => getAccountsByAuthUserId(...args),
}));

const apiPost = vi.fn(async () => []);
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({
    post: apiPost,
    get: (...args: unknown[]) => getSidebarUser(...args),
  }),
}));

vi.mock('@iconicedu/web/lib/org/queries/org.query', () => ({
  getOrgsByIds: (...args: unknown[]) => getOrgsByIds(...args),
}));

const makeChannel = (id: string, participantIds: string[]) =>
  ({
    ids: { id, orgId: 'org-1' },
    basics: { kind: 'dm' },
    collections: {
      participants: participantIds.map((participantId) => ({
        ids: { id: participantId, orgId: 'org-1', accountId: `account-${participantId}` },
        profile: {
          displayName: `User ${participantId}`,
          avatar: { url: null, source: 'seed' },
        },
      })),
      readState: { channelId: id, unreadCount: 0 },
    },
  }) as any;

describe('loadSidebarContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    buildChannelsSidebarProjection.mockReset();
    getLatestMessagesByChannelId.mockReset();
    getChannelReadStatesByAccountIds.mockReset();
    getThreadReadStatesByAccountIds.mockReset();
    getSidebarUser.mockReset();
    getAccountsByAuthUserId.mockReset();
    getOrgsByIds.mockReset();
    getAccountsByAuthUserId.mockResolvedValue({ data: [] });
    getOrgsByIds.mockResolvedValue({ data: [] });
    buildChannelsSidebarProjection.mockResolvedValue([]);
    getLatestMessagesByChannelId.mockResolvedValue(new Map());
    getChannelReadStatesByAccountIds.mockResolvedValue({ data: [] });
    getThreadReadStatesByAccountIds.mockResolvedValue({ data: [] });
  });

  it('filters direct messages for guardians to only include their channels', async () => {
    getSidebarUser.mockResolvedValueOnce({
      accountVM: { ids: { id: 'account-1', orgId: 'org-1' } },
      profileVM: {
        ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
        kind: 'guardian',
      },
    });

    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              is: () => ({ data: [], error: null }),
            }),
          }),
        }),
      }),
    } as any;

    const baseSidebarData = {
      navigation: { navMain: [] },
      collections: {
        learningSpaces: [],
        directMessages: [
          makeChannel('dm-1', ['profile-1', 'profile-2']),
          makeChannel('dm-2', ['profile-3']),
        ],
      },
    };

    const result = await loadSidebarContext(supabase, {
      authUser: { id: 'auth-1' },
      account: { id: 'account-1', org_id: 'org-1' },
      effectiveProfileRow: { id: 'profile-1' } as any,
      baseSidebarData,
    });

    expect(result.sidebarData.collections.directMessages).toHaveLength(1);
    expect(result.sidebarData.collections.directMessages[0].ids.id).toBe('dm-1');
    expect(getSidebarUser).toHaveBeenCalledWith('/accounts/account-1/sidebar-user', {
      profileId: 'profile-1',
    });
  });

  it('includes child direct messages for guardians', async () => {
    buildChannelsSidebarProjection.mockResolvedValueOnce([
      makeChannel('dm-child', ['child', 'other']),
    ]);
    getChannelReadStatesByAccountIds.mockResolvedValueOnce({
      data: [{ channel_id: 'dm-child', account_id: 'account-child', unread_count: 3 }],
    });
    getSidebarUser.mockResolvedValueOnce({
      accountVM: { ids: { id: 'account-1', orgId: 'org-1' } },
      profileVM: {
        ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
        kind: 'guardian',
        children: {
          items: [
            { ids: { id: 'profile-child', orgId: 'org-1', accountId: 'account-child' } },
          ],
        },
      },
    });

    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              is: () => ({ data: [], error: null }),
            }),
          }),
        }),
      }),
    } as any;

    const baseSidebarData = {
      navigation: { navMain: [] },
      collections: {
        learningSpaces: [],
        directMessages: [makeChannel('dm-guardian', ['profile-1', 'profile-other'])],
      },
    };

    const result = await loadSidebarContext(supabase, {
      authUser: { id: 'auth-1' },
      account: { id: 'account-1', org_id: 'org-1' },
      effectiveProfileRow: { id: 'profile-1' } as any,
      baseSidebarData,
    });

    expect(buildChannelsSidebarProjection).toHaveBeenCalledWith(supabase, 'org-1', {
      accountId: 'account-1',
    });
    expect(getChannelReadStatesByAccountIds).toHaveBeenCalledWith(supabase, 'org-1', [
      'account-child',
    ]);
    expect(getThreadReadStatesByAccountIds).toHaveBeenCalledWith(supabase, 'org-1', [
      'account-child',
    ]);
    expect(
      result.sidebarData.collections.directMessages.map((channel: any) => channel.ids.id),
    ).toEqual(expect.arrayContaining(['dm-guardian', 'dm-child']));
    const childChannel = result.sidebarData.collections.directMessages.find(
      (channel: any) => channel.ids.id === 'dm-child',
    );
    expect(childChannel.collections.readState.unreadCount).toBe(3);
  });

  it('adds organization switcher items from all auth-user accounts', async () => {
    getSidebarUser.mockResolvedValueOnce({
      accountVM: { ids: { id: 'account-1', orgId: 'org-1' } },
      profileVM: {
        ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
        kind: 'guardian',
      },
    });
    getAccountsByAuthUserId.mockResolvedValueOnce({
      data: [{ org_id: 'org-2' }, { org_id: 'org-1' }],
    });
    getOrgsByIds.mockResolvedValueOnce({
      data: [
        { id: 'org-1', name: 'ICONIC Academy', slug: 'iconic-academy' },
        { id: 'org-2', name: 'Second Campus', slug: 'second-campus' },
      ],
    });

    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              is: () => ({ data: [], error: null }),
            }),
          }),
        }),
      }),
    } as any;

    const result = await loadSidebarContext(supabase, {
      authUser: { id: 'auth-1' },
      account: { id: 'account-1', org_id: 'org-1' },
      effectiveProfileRow: { id: 'profile-1' } as any,
      baseSidebarData: {
        navigation: { navMain: [] },
        collections: { learningSpaces: [], directMessages: [] },
      } as any,
    });

    expect(result.sidebarData.organizations).toEqual([
      {
        id: 'org-1',
        name: 'ICONIC Academy',
        slug: 'iconic-academy',
        url: '/iconic-academy',
        isCurrent: true,
      },
      {
        id: 'org-2',
        name: 'Second Campus',
        slug: 'second-campus',
        url: '/second-campus',
        isCurrent: false,
      },
    ]);
  });

  it('asks apps/api to accept the account’s pending family invites, and loads on if it fails', async () => {
    getSidebarUser.mockResolvedValue({
      accountVM: { ids: { id: 'account-1', orgId: 'org-1' } },
      profileVM: {
        ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
        kind: 'educator',
      },
    });
    const from = vi.fn();
    const input = {
      authUser: { id: 'auth-1' },
      account: { id: 'account-1', org_id: 'org-1' },
      effectiveProfileRow: { id: 'profile-1' } as any,
      baseSidebarData: {
        navigation: { navMain: [] },
        collections: { learningSpaces: [], directMessages: [] },
      },
    } as any;

    await loadSidebarContext({ from } as any, input);
    expect(apiPost).toHaveBeenCalledWith('/family-invites/auto-accept', {
      orgId: 'org-1',
    });
    expect(from).not.toHaveBeenCalledWith('family_link_invites');

    apiPost.mockRejectedValueOnce(new Error('API down'));
    await expect(loadSidebarContext({ from } as any, input)).resolves.toBeTruthy();
  });
});
