import type { ChannelListItem } from '@/lib/api/types';

export type ConversationActionKey =
  | 'mark-read'
  | 'mark-unread'
  | 'notifications'
  | 'hide'
  | 'show'
  | 'archive';

/** True when the row shows the unread treatment (counts or an explicit mark). */
export function conversationHasUnread(item: ChannelListItem): boolean {
  return (
    (item.unread_count ?? 0) + (item.thread_unread_count ?? 0) > 0 ||
    item.is_manually_unread === true
  );
}

/**
 * The operations a conversation-list tile offers, in menu order. Supervised
 * inboxes belong to the child, so a guardian can only hide them; read state
 * and notification settings stay the child's own.
 */
export function getConversationActions(input: {
  item: ChannelListItem;
  isHidden: boolean;
  /** Staff/admins archive DMs and classrooms. */
  canArchive: boolean;
  /** The per-conversation notification controls flag. */
  notificationControlsEnabled: boolean;
}): ConversationActionKey[] {
  const { item, isHidden, canArchive, notificationControlsEnabled } = input;
  const actions: ConversationActionKey[] = [];
  if (!item.is_supervised) {
    actions.push(conversationHasUnread(item) ? 'mark-read' : 'mark-unread');
    if (notificationControlsEnabled) actions.push('notifications');
  }
  actions.push(isHidden ? 'show' : 'hide');
  if (canArchive && !item.is_supervised) actions.push('archive');
  return actions;
}

/** Notification settings scope for a tile, matching the conversation info sheet. */
export function conversationNotificationScope(item: ChannelListItem): {
  scopeKind: 'channel' | 'learning_space';
  scopeId: string;
} {
  return {
    scopeKind: item.is_learning_space ? 'learning_space' : 'channel',
    scopeId: item.id,
  };
}
