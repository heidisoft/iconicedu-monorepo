import type { ChannelVM, OrgPermissionKey, UserProfileVM } from '@iconicedu/shared-types';

/**
 * Whether staff looking at a conversation they are not in may only read it. apps/api
 * refuses their messages; this keeps the page from offering a composer it would refuse.
 * Support is open to those who answer it, and `messages.post` covers classrooms.
 */
export function isStaffObserverReadOnlyChannel(
  channel: ChannelVM,
  accountId: string,
  profile: UserProfileVM | null | undefined,
  permissions: readonly OrgPermissionKey[] = [],
): boolean {
  if (profile?.kind !== 'staff' && !permissions.length) return false;
  const isMember = (channel.collections.participants ?? []).some(
    (participant) =>
      participant.ids.accountId === accountId || participant.ids.id === profile?.ids?.id,
  );
  if (isMember || channel.basics.purpose === 'support') return false;
  // Anyone may post in a public channel, which adds them to it.
  if (channel.basics.kind === 'channel' && channel.basics.visibility === 'public') {
    return false;
  }
  if (channel.basics.purpose === 'learning-space') {
    return !permissions.includes('messages.post');
  }
  return true;
}
