import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  }),
}));
vi.mock('@iconicedu/web/lib/family-view/actor-context', () => ({
  requireParentActorContext: async () => ({ account: { id: 'parent', org_id: 'org' } }),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post: mocks.post, delete: mocks.del }),
}));

import { revokeFamilyInviteAction, sendFamilyInviteAction } from './family-invite';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'user' } } });
  mocks.post.mockResolvedValue({ id: 'invite' });
});

it('asks apps/api to send the invite in the guardian’s organization', async () => {
  await expect(
    sendFamilyInviteAction({
      invitedRole: 'child',
      invitedEmail: 'child@example.invalid',
      targetAccountId: 'child-account',
    }),
  ).resolves.toEqual({ id: 'invite' });
  expect(mocks.post).toHaveBeenCalledExactlyOnceWith('/family-invites', {
    orgId: 'org',
    invitedRole: 'child',
    invitedEmail: 'child@example.invalid',
    invitedPhoneE164: null,
    targetAccountId: 'child-account',
  });
  expect(mocks.from).not.toHaveBeenCalled();
});

it('asks apps/api to cancel the invite, touching no table itself', async () => {
  await revokeFamilyInviteAction({ inviteId: 'invite' });
  expect(mocks.del).toHaveBeenCalledExactlyOnceWith('/family-invites/invite?orgId=org');
  expect(mocks.from).not.toHaveBeenCalled();
});

it('rejects unauthenticated callers before calling the API', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  await expect(revokeFamilyInviteAction({ inviteId: 'invite' })).rejects.toThrow(
    'Unauthorized',
  );
  await expect(
    sendFamilyInviteAction({
      invitedRole: 'guardian',
      invitedEmail: 'a@example.invalid',
    }),
  ).rejects.toThrow('Unauthorized');
  expect(mocks.del).not.toHaveBeenCalled();
  expect(mocks.post).not.toHaveBeenCalled();
});
