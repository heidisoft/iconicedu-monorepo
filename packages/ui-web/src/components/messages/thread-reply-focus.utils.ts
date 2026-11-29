import type { MessageVM } from '@iconicedu/shared-types';

/** How long the reply a notification linked to stays highlighted. */
export const FOCUS_REPLY_HIGHLIGHT_MS = 4000;

/**
 * Why a message's thread should open on its own, or null when it should not.
 * Gated by `enableThreadReplyFocus`. A link to the thread wins over unread
 * replies; each new reply (or new link) opens it again after it was collapsed.
 */
export function resolveThreadAutoOpenKey(input: {
  enabled: boolean;
  message: MessageVM;
  focusThreadId?: string | null;
  focusReplyId?: string | null;
}): string | null {
  if (!input.enabled) return null;
  const thread = input.message.social.thread;
  if (!thread || thread.stats.messageCount <= 0) return null;
  const parentId = thread.parent.messageId ?? input.message.ids.id;
  if (parentId !== input.message.ids.id) return null;
  if (input.focusThreadId && thread.ids.id === input.focusThreadId) {
    return `focus:${input.focusReplyId ?? ''}`;
  }
  const unreadCount = thread.readState?.unreadCount ?? 0;
  return unreadCount > 0 ? `unread:${thread.stats.lastReplyAt ?? ''}` : null;
}

/** A reply the reader had not seen when the thread opened (never their own). */
export function isNewInlineReply(input: {
  enabled: boolean;
  replyIndex: number;
  unreadStartIndex: number;
  isOwnReply: boolean;
}): boolean {
  return (
    input.enabled &&
    input.unreadStartIndex >= 0 &&
    input.replyIndex >= input.unreadStartIndex &&
    !input.isOwnReply
  );
}
