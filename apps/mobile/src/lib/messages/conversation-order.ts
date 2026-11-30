import type { DirectMessageContact } from '@iconicedu/shared-types';
import type { ChannelListItem } from '@/lib/api/types';

export function compareConversations(a: ChannelListItem, b: ChannelListItem): number {
  const unread = (item: ChannelListItem) =>
    Number(
      item.is_manually_unread === true ||
        (item.unread_count ?? 0) + (item.thread_unread_count ?? 0) > 0,
    );
  return (
    unread(b) - unread(a) ||
    (b.last_message_at ?? '').localeCompare(a.last_message_at ?? '') ||
    (a.topic ?? '').localeCompare(b.topic ?? '') ||
    a.id.localeCompare(b.id)
  );
}

export function matchesConversationSearch(
  item: ChannelListItem,
  search: string,
): boolean {
  const term = search.trim().toLocaleLowerCase();
  return (
    !term ||
    [
      item.topic,
      item.description,
      ...(item.student_profiles ?? []).map((student) => student.name),
      ...(item.participant_profiles ?? []).map((participant) => participant.name),
      ...(item.participants ?? []).map(
        (p) => p.display_name || [p.first_name, p.last_name].filter(Boolean).join(' '),
      ),
      item.supervised_child_name,
    ].some((value) => value?.toLocaleLowerCase().includes(term))
  );
}

/** Reflect the API directory in the active list while preserving staff/support chats. */
export function filterEligibleDirectMessages(
  conversations: ChannelListItem[],
  contacts: DirectMessageContact[],
  profileKind: string | null,
  contactsReady: boolean,
): ChannelListItem[] {
  if (!contactsReady || (profileKind !== 'guardian' && profileKind !== 'educator')) {
    return conversations;
  }
  const counterpartKind = profileKind === 'guardian' ? 'educator' : 'guardian';
  const eligibleIds = new Set(contacts.map((contact) => contact.id));
  return conversations.filter(
    (conversation) =>
      !(conversation.participants ?? []).some(
        (participant) =>
          participant.kind === counterpartKind && !eligibleIds.has(participant.id),
      ),
  );
}

/**
 * Staff can reach every classroom and every parent or tutor, so their All list
 * keeps only what they take part in: classrooms they belong to or posted in,
 * and DMs where a message has been sent. Everyone else sees their list as is.
 */
export function filterEngagedConversations(
  conversations: ChannelListItem[],
  profileKind: string | null,
): ChannelListItem[] {
  if (profileKind !== 'staff') return conversations;
  return conversations.filter((conversation) =>
    conversation.is_learning_space
      ? conversation.viewer_engaged !== false
      : conversation.kind !== 'dm' || !!conversation.last_message_at,
  );
}
