import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMenuSectionVM, UserProfileVM } from '@iconicedu/shared-types';
import type { AdminMenuOptions } from '@iconicedu/web/components/admin/admin-area-menu';

const { get, post, router, openWorkspace } = vi.hoisted(() => ({
  openWorkspace: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@iconicedu/web/lib/org/open-workspace', () => ({ openWorkspace }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post }),
}));

import { useWorkspaceNavigation } from './use-workspace-navigation';

const sections: AdminMenuSectionVM[] = [
  { title: 'Users', iconKey: 'users', url: '/i/admin/users' },
  { title: 'Settings', iconKey: 'settings', url: '/i/admin/settings/general' },
];

const menu: AdminMenuOptions = {
  basePath: '/i',
  payments: true,
  billingOperations: true,
  memberPolicies: true,
  permissions: ['settings.general', 'classrooms.view'],
};

function setup(
  kind: string,
  options: AdminMenuOptions = menu,
  canCreateWorkspace = false,
) {
  const profile = { kind, ids: { id: 'me', orgId: 'org-1' } } as UserProfileVM;
  return renderHook(() =>
    useWorkspaceNavigation({
      menu: options,
      sections,
      supabase: {} as never,
      profile,
      canCreateWorkspace,
    }),
  ).result.current;
}

const contact = { id: 'them', name: 'Ada', kind: 'educator' } as const;

describe('useWorkspaceNavigation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gives staff their admin areas, classroom search and colleagues', async () => {
    const workspace = setup('staff');
    expect(workspace.adminAreas).toEqual(sections);
    expect(workspace.canFindClassrooms).toBe(true);
    await workspace.directMessages?.loadContacts();
    expect(get).toHaveBeenCalledWith('/channels/dm-contacts', {
      orgId: 'org-1',
      profileId: 'me',
      includeStaff: true,
    });
  });

  it('does not offer classroom search without permission to see classrooms', () => {
    expect(setup('staff', { ...menu, permissions: [] }).canFindClassrooms).toBe(false);
  });

  it('gives parents and tutors messages only, and students neither', () => {
    for (const kind of ['guardian', 'educator']) {
      const workspace = setup(kind);
      expect(workspace.adminAreas).toEqual([]);
      expect(workspace.canFindClassrooms).toBe(false);
      expect(workspace.directMessages).toBeDefined();
    }
    expect(setup('child').directMessages).toBeUndefined();
  });

  it('creates a workspace and opens it, only when allowed', async () => {
    expect(setup('staff').createWorkspace).toBeUndefined();
    post.mockResolvedValue({ org: { slug: 'north' } });
    const input = {
      name: 'North',
      slug: 'north',
      timezone: 'Australia/Sydney',
      currency: 'AUD',
      contactEmail: 'hello@example.invalid',
      contactPhone: null,
      websiteUrl: null,
      address: null,
    };
    await setup('staff', menu, true).createWorkspace?.(input);
    expect(post).toHaveBeenCalledWith('/orgs/bootstrap', input);
    expect(openWorkspace).toHaveBeenCalledWith('north');
  });

  it('opens the conversation the API returns', async () => {
    post.mockResolvedValue({ channelId: 'dm-1' });
    await setup('guardian').directMessages?.start(contact);
    expect(post).toHaveBeenCalledWith('/channels/ensure-dm', {
      orgId: 'org-1',
      profileId: 'me',
      otherProfileId: 'them',
    });
    expect(router.push).toHaveBeenCalledWith('/i/dm/dm-1');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('says so when the API refuses the conversation', async () => {
    post.mockResolvedValue(undefined);
    await expect(setup('guardian').directMessages?.start(contact)).rejects.toThrow(
      'Ada is no longer available for messaging.',
    );
    expect(router.push).not.toHaveBeenCalled();
  });
});
