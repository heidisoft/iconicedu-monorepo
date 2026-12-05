import type { MessageVM, ReactionVM } from '@iconicedu/shared-types';

/** Replies shown before "View N earlier replies" when a thread is collapsed. */
export const THREAD_COLLAPSED_REPLY_LIMIT = 2;

/** Compact relative time for comment headers: "now", "5m", "2h", "3d", "2w". */
export function formatCommentTime(iso: string, now: number = Date.now()): string {
  const diffMs = Math.max(0, now - new Date(iso).getTime());
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return `${Math.floor(days / 7)}w`;
}

/** Toggles the viewer's reaction locally so the UI responds before the API does. */
export function applyOptimisticReaction(
  reactions: ReactionVM[] | undefined,
  emoji: string,
  currentAccountId?: string,
): ReactionVM[] {
  const current = reactions ?? [];
  const existing = current.find((reaction) => reaction.emoji === emoji);

  if (existing?.reactedByMe) {
    return existing.count <= 1
      ? current.filter((reaction) => reaction.emoji !== emoji)
      : current.map((reaction) =>
          reaction.emoji === emoji
            ? { ...reaction, count: reaction.count - 1, reactedByMe: false }
            : reaction,
        );
  }

  if (existing) {
    return current.map((reaction) =>
      reaction.emoji === emoji
        ? { ...reaction, count: reaction.count + 1, reactedByMe: true }
        : reaction,
    );
  }

  return [
    ...current,
    {
      emoji,
      count: 1,
      reactedByMe: true,
      sampleUserIds: currentAccountId ? [currentAccountId] : undefined,
    },
  ];
}

/**
 * Which replies a thread shows. Collapsed threads show the latest
 * `limit` replies, but never hide a reply the reader must see (the first
 * unread one, or the one a notification pointed at).
 */
export function selectVisibleThreadReplies(input: {
  replies: MessageVM[];
  expanded: boolean;
  limit?: number;
  mustShowReplyIds?: Array<string | null | undefined>;
}): { visible: MessageVM[]; hiddenCount: number } {
  const { replies, expanded } = input;
  const limit = input.limit ?? THREAD_COLLAPSED_REPLY_LIMIT;
  if (expanded || replies.length <= limit) {
    return { visible: replies, hiddenCount: 0 };
  }

  let start = replies.length - limit;
  for (const id of input.mustShowReplyIds ?? []) {
    if (!id) continue;
    const index = replies.findIndex((reply) => reply.ids.id === id);
    if (index >= 0 && index < start) start = index;
  }

  return { visible: replies.slice(start), hiddenCount: start };
}

/** Replies fetched per page for inline threads (newest page first, then older pages). */
export const THREAD_PAGE_SIZE = 10;

/**
 * Applies a refetched newest page to what is already loaded: keeps the older
 * pages the reader paged back to, and replaces everything from the page's
 * oldest reply onward with the fresh page (new replies, edits, reactions).
 */
export function mergeLatestThreadPage(
  loaded: MessageVM[],
  latestPage: MessageVM[],
): MessageVM[] {
  if (!latestPage.length) return loaded;
  const pageStart = new Date(latestPage[0]!.core.createdAt).getTime();
  const pageIds = new Set(latestPage.map((reply) => reply.ids.id));
  const older = loaded.filter(
    (reply) =>
      !pageIds.has(reply.ids.id) && new Date(reply.core.createdAt).getTime() < pageStart,
  );
  return [...older, ...latestPage];
}

/** Adds an older page in front of the loaded replies, skipping duplicates. */
export function prependOlderReplies(
  loaded: MessageVM[],
  olderPage: MessageVM[],
): MessageVM[] {
  const loadedIds = new Set(loaded.map((reply) => reply.ids.id));
  return [...olderPage.filter((reply) => !loadedIds.has(reply.ids.id)), ...loaded];
}

/**
 * How many earlier replies the "View earlier replies" control stands for:
 * replies loaded but collapsed, plus replies still on the server.
 */
export function countEarlierReplies(input: {
  hiddenLoaded: number;
  loaded: number;
  total?: number;
  hasOlderOnServer: boolean;
}): number {
  const remote = input.hasOlderOnServer
    ? Math.max(0, (input.total ?? 0) - input.loaded)
    : 0;
  return input.hiddenLoaded + remote;
}
