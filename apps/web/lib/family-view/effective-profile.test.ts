import { beforeEach, expect, it, vi } from 'vitest';

const { post, getSelection, clearCookie, getInOrg } = vi.hoisted(() => ({
  post: vi.fn(),
  getSelection: vi.fn(),
  clearCookie: vi.fn(),
  getInOrg: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post }),
}));
vi.mock('@iconicedu/web/lib/family-view/context', () => ({
  getFamilyViewCookieSelection: getSelection,
  clearFamilyViewCookie: clearCookie,
}));
vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountByAuthUserIdInOrg: getInOrg,
}));

import {
  resolveEffectiveProfileForAccountInOrg,
  resolveEffectiveProfileForAuthUserInOrg,
} from './effective-profile';

const account = { id: 'acct-1', org_id: 'org-1', active_profile_id: 'parent' } as never;
const parent = {
  id: 'parent',
  account_id: 'acct-1',
  kind: 'guardian',
  display_name: 'Pat',
};
const kid = { id: 'kid', account_id: 'kid-acct', kind: 'child', display_name: 'Kid' };

beforeEach(() => {
  post.mockReset().mockResolvedValue({
    account,
    activeProfile: parent,
    accountProfiles: [parent],
    guardianProfile: parent,
    linkedChildProfiles: [kid],
  });
  getSelection.mockReset().mockResolvedValue(null);
  clearCookie.mockReset();
  getInOrg.mockReset().mockResolvedValue({ data: account, error: null });
});

it('asks apps/api who the person can be and offers the parent and children', async () => {
  const view = await resolveEffectiveProfileForAccountInOrg({} as never, {
    account,
    authUserId: 'user-1',
  });
  expect(post).toHaveBeenCalledWith('/accounts/acct-1/family-view', {});
  expect(view).toMatchObject({
    effectiveProfile: parent,
    isViewingAsChild: false,
    viewingAsProfileId: null,
  });
  expect(
    view.familySwitchOptions.map((option) => [option.profileId, option.label]),
  ).toEqual([
    ['parent', 'Parent'],
    ['kid', 'Student'],
  ]);
});

it('shows the child the family-view cookie names, and drops a stale cookie', async () => {
  getSelection.mockResolvedValue({
    orgId: 'org-1',
    guardianAccountId: 'acct-1',
    childProfileId: 'kid',
  });
  const view = await resolveEffectiveProfileForAccountInOrg({} as never, {
    account,
    authUserId: 'user-1',
  });
  expect(view).toMatchObject({
    effectiveProfile: kid,
    isViewingAsChild: true,
    viewingAsProfileId: 'kid',
  });

  getSelection.mockResolvedValue({
    orgId: 'org-1',
    guardianAccountId: 'acct-1',
    childProfileId: 'gone',
  });
  const again = await resolveEffectiveProfileForAccountInOrg({} as never, {
    account,
    authUserId: 'user-1',
  });
  expect(again.isViewingAsChild).toBe(false);
  expect(clearCookie).toHaveBeenCalled();
});

it('has no family options for someone who is not a parent', async () => {
  const tutor = { id: 'tutor', account_id: 'acct-1', kind: 'educator' };
  post.mockResolvedValue({
    account,
    activeProfile: tutor,
    accountProfiles: [tutor],
    guardianProfile: null,
    linkedChildProfiles: [],
  });
  const view = await resolveEffectiveProfileForAccountInOrg({} as never, {
    account,
    authUserId: 'user-1',
  });
  expect(view).toMatchObject({ effectiveProfile: tutor, familySwitchOptions: [] });
  expect(getSelection).not.toHaveBeenCalled();
});

it('finds the account in the workspace first, and fails without one', async () => {
  await resolveEffectiveProfileForAuthUserInOrg({} as never, {
    authUserId: 'user-1',
    orgId: 'org-1',
  });
  expect(getInOrg).toHaveBeenCalledWith({}, 'user-1', 'org-1');
  getInOrg.mockResolvedValue({ data: null, error: null });
  await expect(
    resolveEffectiveProfileForAuthUserInOrg({} as never, {
      authUserId: 'user-1',
      orgId: 'org-9',
    }),
  ).rejects.toThrow('Account not found');
});
