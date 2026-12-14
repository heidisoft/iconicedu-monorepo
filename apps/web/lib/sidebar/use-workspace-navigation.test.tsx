import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserProfileVM } from '@iconicedu/shared-types';
import type { AdminMenuOptions } from '@iconicedu/web/components/admin/admin-area-menu';

const { get, post, router } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post }),
}));

import { useWorkspaceNavigation } from './use-workspace-navigation';

const menu: AdminMenuOptions = {
  basePath: '/i',
  payments: true,
  billingOperations: true,
  memberPolicies: true,
  permissions: ['settings.general', 'classrooms.view'],
};

function setup(kind: string, options: AdminMenuOptions = menu) {
  const profile = { kind, ids: { id: 'me', orgId: 'org-1' } } as UserProfileVM;
  return renderHook(() =>
    useWorkspaceNavigation({ menu: options, supabase: {} as never, profile }),
  ).result.current;
}

const contact = { id: 'them', name: 'Ada', kind: 'educator' } as const;

describe('useWorkspaceNavigation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gives staff the settings pages they may open, classroom search and colleagues', async () => {
    const workspace = setup('staff');
    expect(workspace.settingsGroups).toMatchObject([
      { label: 'Organization settings', items: [{ href: '/i/admin/settings/general' }] },
    ]);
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
      expect(workspace.settingsGroups).toEqual([]);
      expect(workspace.canFindClassrooms).toBe(false);
      expect(workspace.directMessages).toBeDefined();
    }
    expect(setup('child').directMessages).toBeUndefined();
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
