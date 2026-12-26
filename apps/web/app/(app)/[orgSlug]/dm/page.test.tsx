import { beforeEach, describe, expect, it, vi } from 'vitest';

import Page from '@iconicedu/web/app/(app)/[orgSlug]/dm/page';

const redirectMock = vi.fn();
const getDashboardAccountContextMock = vi.fn();
const getDashboardProfileContextMock = vi.fn();

vi.mock('next/navigation', () => ({
  redirect: (path: string) => redirectMock(path),
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(() => {
    const orgQuery = {
      eq: vi.fn(() => orgQuery),
      is: vi.fn(() => orgQuery),
      maybeSingle: vi.fn(async () => ({
        data: {
          id: 'org-1',
          slug: 'iconic-academy',
          name: 'Iconic Academy',
        },
        error: null,
      })),
    };
    return {
      from: vi.fn(() => ({
        select: vi.fn(() => orgQuery),
      })),
    };
  }),
}));

vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({
  requireAuthedUser: vi.fn(async () => ({
    id: 'auth-user',
    email: 'iconicedudev+test@gmail.com',
  })),
}));

vi.mock('@iconicedu/web/lib/accounts/getOrCreateAccount', () => ({
  getOrCreateAccount: vi.fn(async () => ({
    account: { id: 'account-1', org_id: 'org-1' },
  })),
}));

// The person to message comes from apps/api's profile views (ADR-038 4f), in the workspace.
vi.mock('@iconicedu/web/lib/profile/builders/user-profile.builder', () => ({
  buildUserProfilesByIds: vi.fn(
    async (_supabase: unknown, orgId: string, ids: string[]) =>
      new Map(
        orgId === 'org-1' && ids.includes('profile-2')
          ? [['profile-2', { ids: { id: 'profile-2', orgId: 'org-1' } }]]
          : [],
      ),
  ),
}));

vi.mock('@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth', () => ({
  getDashboardAccountContext: (...args: unknown[]) =>
    getDashboardAccountContextMock(...args),
  getDashboardProfileContext: (...args: unknown[]) =>
    getDashboardProfileContextMock(...args),
}));

const buildChannelByIdMock = vi.fn();
const buildDirectMessageChannelsWithMessagesMock = vi.fn();
const resolveOrgDashboardPathMock = vi.fn(async () => '/iconic-academy');

vi.mock('@iconicedu/web/lib/channels/builders/channel.builder', () => ({
  buildChannelById: (...args: unknown[]) => buildChannelByIdMock(...args),
  buildDirectMessageChannelsWithMessages: (...args: unknown[]) =>
    buildDirectMessageChannelsWithMessagesMock(...args),
}));

vi.mock('@iconicedu/web/lib/org/resolve-dashboard-path', () => ({
  resolveOrgDashboardPath: (...args: unknown[]) => resolveOrgDashboardPathMock(...args),
}));

describe('d/dm page', () => {
  beforeEach(() => {
    resolveOrgDashboardPathMock.mockClear();
    resolveOrgDashboardPathMock.mockResolvedValue('/iconic-academy');
    getDashboardAccountContextMock.mockReset();
    getDashboardProfileContextMock.mockReset();
    getDashboardAccountContextMock.mockResolvedValue({
      supabase: {},
      account: { id: 'account-1', org_id: 'org-1' },
      dashboardPath: '/iconic-academy',
    });
    getDashboardProfileContextMock.mockResolvedValue({
      profileResponse: { data: { id: 'profile-1' } },
      currentUserProfile: null,
    });
  });

  it('redirects to a provided dm channel id when it exists', async () => {
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-9' },
      basics: { kind: 'dm' },
    });
    await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
      searchParams: { channelId: 'channel-9' },
    });
    expect(redirectMock).toHaveBeenCalledWith('/iconic-academy/dm/channel-9');
  });

  it('hands a user id to the conversation page, which opens or refuses it', async () => {
    buildChannelByIdMock.mockResolvedValueOnce(null);
    buildDirectMessageChannelsWithMessagesMock.mockResolvedValueOnce([]);
    await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
      searchParams: { userId: 'profile-2' },
    });
    expect(redirectMock).toHaveBeenCalledWith('/iconic-academy/dm/profile-2');
  });
});
