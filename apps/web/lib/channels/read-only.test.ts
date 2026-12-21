import type { ChannelVM, OrgPermissionKey, UserProfileVM } from '@iconicedu/shared-types';
import { describe, expect, it } from 'vitest';

import { isStaffObserverReadOnlyChannel } from '@iconicedu/web/lib/channels/read-only';

function readOnly(
  basics: Record<string, unknown>,
  {
    kind = 'staff',
    account = 'outsider',
    permissions = ['messages.view'],
  }: { kind?: string; account?: string; permissions?: string[] } = {},
) {
  const channel = {
    basics: { kind: 'channel', visibility: 'private', purpose: 'general', ...basics },
    collections: { participants: [{ ids: { id: 'p-member', accountId: 'member' } }] },
  } as unknown as ChannelVM;
  const profile = { kind, ids: { id: `p-${account}` } } as unknown as UserProfileVM;
  return isStaffObserverReadOnlyChannel(
    channel,
    account,
    profile,
    permissions as OrgPermissionKey[],
  );
}

describe('isStaffObserverReadOnlyChannel', () => {
  it('is read only for staff in a conversation they are not in', () => {
    expect(readOnly({ kind: 'dm' })).toBe(true);
    expect(readOnly({})).toBe(true);
    // An owner whose own profile is a tutor's is still an observer.
    expect(readOnly({ kind: 'dm' }, { kind: 'educator' })).toBe(true);
  });

  it('lets members, support staff and people in public channels write', () => {
    expect(readOnly({ kind: 'dm' }, { account: 'member' })).toBe(false);
    expect(readOnly({ purpose: 'support' })).toBe(false);
    expect(readOnly({ visibility: 'public' })).toBe(false);
  });

  it('needs messages.post in a classroom', () => {
    expect(readOnly({ purpose: 'learning-space' })).toBe(true);
    expect(
      readOnly({ purpose: 'learning-space' }, { permissions: ['messages.post'] }),
    ).toBe(false);
  });

  it('says nothing about parents and tutors without a staff role', () => {
    expect(readOnly({ kind: 'dm' }, { kind: 'guardian', permissions: [] })).toBe(false);
  });
});
