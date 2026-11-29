import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageVM, ThreadVM } from '@iconicedu/shared-types';

export function findInlineUnreadStartIndex(input: {
  replies: MessageVM[];
  lastReadMessageId?: string;
  unreadCount?: number;
  currentUserId?: string;
}): number {
  const { replies, lastReadMessageId, unreadCount, currentUserId } = input;
  const normalizedUnreadCount = Math.max(0, unreadCount ?? 0);
  if (replies.length === 0) return -1;

  const findIncomingIndex = (startIndex: number): number => {
    for (let index = startIndex; index < replies.length; index += 1) {
      const reply = replies[index];
      if (!currentUserId || reply.core.sender.ids.id !== currentUserId) {
        return index;
      }
    }
    return -1;
  };

  if (lastReadMessageId) {
    const lastReadIndex = replies.findIndex(
      (reply) => reply.ids.id === lastReadMessageId,
    );
    if (lastReadIndex >= 0) {
      return findIncomingIndex(lastReadIndex + 1);
    }
  }

  if (normalizedUnreadCount <= 0) return -1;
  return findIncomingIndex(Math.max(0, replies.length - normalizedUnreadCount));
}

const EMPTY_ID_SET: ReadonlySet<string> = new Set();
/** How long the reply a notification pointed at stays highlighted. */
export const FOCUS_REPLY_HIGHLIGHT_MS = 4000;

/**
 * Why a thread should open on its own, or null when it should not. A
 * notification focus wins over unread replies so each new notification tap
 * reopens the thread even after the parent collapsed it.
 */
export function resolveThreadAutoExpandKey(input: {
  enabled: boolean;
  hasThread: boolean;
  unreadCount: number;
  isFocusedThread: boolean;
  focusReplyId?: string | null;
}): string | null {
  if (!input.enabled || !input.hasThread) return null;
  if (input.isFocusedThread) return `focus:${input.focusReplyId ?? ''}`;
  return input.unreadCount > 0 ? 'unread' : null;
}

/** IDs of the replies that are new to the reader: unread and not their own. */
export function collectNewReplyIds(input: {
  replies: MessageVM[];
  lastReadMessageId?: string;
  unreadCount?: number;
  currentUserId?: string;
}): string[] {
  const start = findInlineUnreadStartIndex(input);
  if (start < 0) return [];
  return input.replies
    .slice(start)
    .filter(
      (reply) => !input.currentUserId || reply.core.sender.ids.id !== input.currentUserId,
    )
    .map((reply) => reply.ids.id);
}

/**
 * Thread state for a message's inline replies, shared by the classic and feed
 * themes. Gated by `enableThreadReplyFocus`, it opens the thread when it gets
 * unread replies or a notification points at it, remembers which replies were
 * new so their "New" tags survive the thread being marked read, and briefly
 * highlights the reply a notification pointed at.
 */
export function useThreadReplyFocusState({
  enabled,
  thread,
  isFocusedThread = false,
  focusReplyId = null,
}: {
  enabled: boolean;
  thread: ThreadVM | null | undefined;
  isFocusedThread?: boolean;
  focusReplyId?: string | null;
}) {
  const autoExpandKey = resolveThreadAutoExpandKey({
    enabled,
    hasThread: !!thread && thread.stats.messageCount > 0,
    unreadCount: thread?.readState?.unreadCount ?? 0,
    isFocusedThread,
    focusReplyId,
  });
  const [threadExpanded, setThreadExpanded] = useState(autoExpandKey !== null);
  const handledKeyRef = useRef<string | null>(autoExpandKey);
  const [newReplyIds, setNewReplyIds] = useState<ReadonlySet<string>>(EMPTY_ID_SET);
  const [highlightedReplyId, setHighlightedReplyId] = useState<string | null>(
    autoExpandKey !== null && isFocusedThread ? focusReplyId : null,
  );

  // Each trigger opens the thread once; collapsing keeps it closed until the next one.
  useEffect(() => {
    if (autoExpandKey === null) {
      if (!isFocusedThread) handledKeyRef.current = null;
      return;
    }
    if (handledKeyRef.current === autoExpandKey) return;
    handledKeyRef.current = autoExpandKey;
    setThreadExpanded(true);
    if (isFocusedThread && focusReplyId) setHighlightedReplyId(focusReplyId);
  }, [autoExpandKey, isFocusedThread, focusReplyId]);

  useEffect(() => {
    if (!highlightedReplyId) return;
    const timer = setTimeout(() => setHighlightedReplyId(null), FOCUS_REPLY_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightedReplyId]);

  useEffect(() => {
    if (!threadExpanded) setNewReplyIds(EMPTY_ID_SET);
  }, [threadExpanded]);

  /** Call with the loaded replies before marking the thread read. */
  const rememberNewReplies = useCallback(
    (input: Parameters<typeof collectNewReplyIds>[0]) => {
      if (!enabled) return;
      const fresh = collectNewReplyIds(input);
      if (!fresh.length) return;
      setNewReplyIds((prev) =>
        fresh.every((id) => prev.has(id)) ? prev : new Set([...prev, ...fresh]),
      );
    },
    [enabled],
  );

  return {
    threadExpanded,
    setThreadExpanded,
    newReplyIds,
    highlightedReplyId,
    rememberNewReplies,
  };
}
