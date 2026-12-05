import type { MessageVM } from '@iconicedu/shared-types';

/**
 * Incremental realtime updates for a conversation.
 *
 * Every realtime event used to invalidate the whole message window, refetching
 * the full page (and, through it, every open thread). Instead, each event is
 * mapped to the one top-level message it changes; those ids are batched,
 * fetched by id with their thread previews, and merged into the cached list.
 */

/** The columns a `messages` realtime event carries that matter here. */
export type RealtimeMessageRow = {
  id?: string | null;
  thread_parent_id?: string | null;
  thread_id?: string | null;
  deleted_at?: string | null;
};

export type RealtimeMessageChange =
  /** Re-fetch this top-level message (new, edited, or one of its replies changed). */
  | { kind: 'refresh'; messageId: string }
  /** Drop this top-level message from the list. */
  | { kind: 'remove'; messageId: string }
  /** Not a message this list shows; nothing to do. */
  | { kind: 'ignore' };

/** Finds the top-level message in the list that owns a thread. */
function findParentByThreadId(messages: MessageVM[], threadId: string): string | null {
  return (
    messages.find((message) => message.social?.thread?.ids.id === threadId)?.ids.id ??
    null
  );
}

/** Finds the top-level message whose loaded thread preview contains a reply. */
function findParentOfPreviewReply(messages: MessageVM[], replyId: string): string | null {
  return (
    messages.find((message) =>
      message.social?.thread?.previewReplies?.some((reply) => reply.ids.id === replyId),
    )?.ids.id ?? null
  );
}

/**
 * Which top-level message a `messages` INSERT / UPDATE / DELETE changes. A reply
 * refreshes its parent, so the parent's reply count and preview stay current.
 */
export function resolveMessageRowChange(
  event: 'INSERT' | 'UPDATE' | 'DELETE',
  row: RealtimeMessageRow | null | undefined,
  messages: MessageVM[],
): RealtimeMessageChange {
  const id = row?.id ?? null;
  if (!id) return { kind: 'ignore' };

  const parentId =
    row?.thread_parent_id ??
    (row?.thread_id ? findParentByThreadId(messages, row.thread_id) : null) ??
    // DELETE events carry only the primary key, so look the reply up instead.
    findParentOfPreviewReply(messages, id);
  if (parentId && parentId !== id) {
    return messages.some((message) => message.ids.id === parentId)
      ? { kind: 'refresh', messageId: parentId }
      : { kind: 'ignore' };
  }
  // A reply to a parent this list has not loaded: never treat it as a new
  // top-level message (by-ids would return the reply itself). Parents carry
  // their own thread_id too, so thread_id alone marks a reply only for a row
  // the list does not hold; a new top-level message has no thread yet.
  const inList = messages.some((message) => message.ids.id === id);
  if (row?.thread_parent_id || (row?.thread_id && !inList)) return { kind: 'ignore' };

  if (event === 'DELETE' || row?.deleted_at) {
    return messages.some((message) => message.ids.id === id)
      ? { kind: 'remove', messageId: id }
      : { kind: 'ignore' };
  }
  return { kind: 'refresh', messageId: id };
}

/**
 * Which top-level message a reaction or payload change belongs to, or null when
 * it is for a message this list does not show (another channel in the org).
 */
export function resolveRelatedMessageId(
  messageId: string | null | undefined,
  messages: MessageVM[],
): string | null {
  if (!messageId) return null;
  if (messages.some((message) => message.ids.id === messageId)) return messageId;
  return findParentOfPreviewReply(messages, messageId);
}

/**
 * Top-level messages whose reactions might have changed, newest first, for a
 * reaction removal: its realtime event carries only the reaction's own id (rows
 * are hard-deleted, and Supabase strips old records to the primary key under
 * RLS), so the message it was on is unknown. Includes parents whose previewed
 * replies show reactions.
 */
export function messageIdsWithReactions(messages: MessageVM[], limit: number): string[] {
  const ids: string[] = [];
  for (let index = messages.length - 1; index >= 0 && ids.length < limit; index -= 1) {
    const message = messages[index]!;
    const hasReactions =
      (message.social?.reactions?.length ?? 0) > 0 ||
      (message.social?.thread?.previewReplies ?? []).some(
        (reply) => (reply.social?.reactions?.length ?? 0) > 0,
      );
    if (hasReactions) ids.push(message.ids.id);
  }
  return ids;
}

/**
 * Merges messages fetched by id into the cached list: replaces the ones it
 * already has, adds new ones in time order, and drops requested ids the server
 * no longer returns (deleted, or no longer visible to this viewer).
 */
export function applyRefreshedMessages(
  current: MessageVM[] | undefined,
  fetched: MessageVM[],
  requestedIds: string[],
): MessageVM[] {
  const existing = current ?? [];
  const fetchedById = new Map(fetched.map((message) => [message.ids.id, message]));
  const requested = new Set(requestedIds);

  const kept = existing
    .filter(
      (message) => !requested.has(message.ids.id) || fetchedById.has(message.ids.id),
    )
    .map((message) => fetchedById.get(message.ids.id) ?? message);

  const keptIds = new Set(kept.map((message) => message.ids.id));
  const added = fetched.filter((message) => !keptIds.has(message.ids.id));
  if (!added.length) return kept;

  return [...kept, ...added].sort(
    (a, b) => new Date(a.core.createdAt).getTime() - new Date(b.core.createdAt).getTime(),
  );
}

export function removeMessagesById(
  current: MessageVM[] | undefined,
  messageIds: Set<string>,
): MessageVM[] | undefined {
  if (!current || !messageIds.size) return current;
  return current.filter((message) => !messageIds.has(message.ids.id));
}

/**
 * Collects message ids over a short window and hands them over in one batch,
 * so a burst of events (a reply bumps both `messages` and `threads`, a
 * reaction storm) costs one by-ids request.
 */
export function createRefreshBatcher(input: {
  delayMs: number;
  onFlush: (messageIds: string[]) => void;
}) {
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    const ids = Array.from(pending);
    pending = new Set();
    if (ids.length) input.onFlush(ids);
  };

  return {
    request(messageId: string) {
      pending.add(messageId);
      if (!timer) timer = setTimeout(flush, input.delayMs);
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = new Set();
    },
  };
}
