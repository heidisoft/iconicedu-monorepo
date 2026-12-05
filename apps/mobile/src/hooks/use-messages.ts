import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useMemo, useState } from 'react';
import {
  queryKeys,
  fetchChannelMessages,
  fetchMessagesByIds,
  toggleReaction as apiToggleReaction,
} from '@/lib/api/queries';
import { supabase } from '@/lib/supabase/client';
import { mergeOptimisticMessages } from '@/lib/messages/optimistic-message';
import {
  applyRefreshedMessages,
  createRefreshBatcher,
  messageIdsWithReactions,
  removeMessagesById,
  resolveMessageRowChange,
  resolveRelatedMessageId,
  type RealtimeMessageRow,
} from '@/lib/messages/realtime-message-refresh';
import type { MessageVM, ReactionVM } from '@iconicedu/shared-types';

// ─── Typing constants ─────────────────────────────────────────────────────────

const TYPING_REMOTE_TIMEOUT_MS = 4000; // remove user from list after this long without an event
const TYPING_THROTTLE_MS = 1500; // min interval between start broadcasts
const TYPING_STOP_DELAY_MS = 2500; // auto-send stop after this much inactivity

/** Messages per page: the newest page opens the conversation, older pages load on scroll up. */
export const MESSAGE_PAGE_SIZE = 10;

/**
 * Newest replies each thread brings with its parent, so inline threads render
 * with it instead of fetching one by one.
 */
export const THREAD_PREVIEW_SIZE = 2;

/**
 * How long a conversation's messages stay cached after its screen closes.
 * Coming back within this window paints the cached page (threads included)
 * at once and refreshes in the background, instead of loading from scratch.
 */
export const MESSAGES_CACHE_TIME_MS = 30 * 60 * 1000;

/** Realtime events arriving within this window share one by-ids request. */
const REALTIME_REFRESH_DELAY_MS = 150;
/** Fallback full refetch (no org yet, or a by-ids failure) waits for the burst to end. */
const REALTIME_INVALIDATE_DELAY_MS = 300;
/** The by-ids endpoint's cap per request. */
const MESSAGES_BY_IDS_CHUNK = 50;
/** Messages re-checked when a reaction removal cannot be traced to one message. */
const REACTION_REMOVAL_REFRESH_LIMIT = 20;

type TypingPayload = {
  profileId?: string;
  name?: string; // included by mobile; absent in web payloads
  isTyping?: boolean; // true = start, false = stop; absent in legacy mobile payloads
};

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useMessages(
  channelId: string,
  currentProfileId = '',
  currentAccountId = '',
  /** Display name of the local user — used in outgoing typing broadcasts. */
  myTypingName = '',
  /** org_id — enables threads table realtime subscription for reply-count updates. */
  orgId = '',
) {
  const queryClient = useQueryClient();

  // Pages loaded so far. Refetches (realtime events, mark-read, pull to
  // refresh) reload the same window, so older pages the user scrolled back to
  // are not dropped and the list does not jump.
  const loadedPagesRef = useRef(1);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.messages(channelId, currentProfileId),
    queryFn: () =>
      fetchChannelMessages(
        orgId,
        channelId,
        currentProfileId,
        currentAccountId,
        loadedPagesRef.current * MESSAGE_PAGE_SIZE,
        undefined,
        THREAD_PREVIEW_SIZE,
      ),
    enabled: !!channelId && !!orgId,
    gcTime: MESSAGES_CACHE_TIME_MS,
  });

  // ── Instant send (enable-mobile-instant-send) ─────────────────────────────
  // In-flight messages live outside the query cache so a realtime refetch that
  // lands mid-send can't wipe them; each drops out once the server returns a
  // message with the same id (the server stores clientMessageId as the id).
  const [optimisticMessages, setOptimisticMessages] = useState<MessageVM[]>([]);
  useEffect(() => {
    setOptimisticMessages([]);
  }, [channelId]);
  useEffect(() => {
    if (!query.data || !optimisticMessages.length) return;
    const confirmed = new Set(query.data.map((message) => message.ids.id));
    if (optimisticMessages.some((message) => confirmed.has(message.ids.id))) {
      setOptimisticMessages((current) =>
        current.filter((message) => !confirmed.has(message.ids.id)),
      );
    }
  }, [query.data, optimisticMessages]);
  const addOptimisticMessage = useCallback((message: MessageVM) => {
    setOptimisticMessages((current) => [...current, message]);
  }, []);
  const dropOptimisticMessage = useCallback((messageId: string) => {
    setOptimisticMessages((current) =>
      current.filter((message) => message.ids.id !== messageId),
    );
  }, []);
  const mergedMessages = useMemo(
    () => mergeOptimisticMessages(query.data, optimisticMessages),
    [query.data, optimisticMessages],
  );
  const sendingMessageIds = useMemo(
    () => new Set(optimisticMessages.map((message) => message.ids.id)),
    [optimisticMessages],
  );

  // ── Typing state ──────────────────────────────────────────────────────────

  /** profileId → displayName for users currently typing */
  const [typingMap, setTypingMap] = useState<Map<string, string>>(new Map());

  // Stable refs so typing callbacks don't need to be recreated on every render
  const myTypingNameRef = useRef(myTypingName);
  const currentProfileIdRef = useRef(currentProfileId);
  useEffect(() => {
    myTypingNameRef.current = myTypingName;
  }, [myTypingName]);
  useEffect(() => {
    currentProfileIdRef.current = currentProfileId;
  }, [currentProfileId]);
  const currentAccountIdRef = useRef(currentAccountId);
  useEffect(() => {
    currentAccountIdRef.current = currentAccountId;
  }, [currentAccountId]);

  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const remoteTimeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastSentRef = useRef(0);
  const isTypingRef = useRef(false);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Realtime subscription (messages + threads + typing) ──────────────────

  useEffect(() => {
    if (!channelId) return;

    const messagesKey = () => queryKeys.messages(channelId, currentProfileIdRef.current);
    const cachedMessages = () =>
      queryClient.getQueryData<MessageVM[]>(messagesKey()) ?? [];

    // Fallback: one full window refetch after a burst of events settles.
    let invalidateTimer: ReturnType<typeof setTimeout> | null = null;
    const invalidateSoon = () => {
      if (invalidateTimer) clearTimeout(invalidateTimer);
      invalidateTimer = setTimeout(() => {
        invalidateTimer = null;
        void queryClient.invalidateQueries({ queryKey: messagesKey() });
      }, REALTIME_INVALIDATE_DELAY_MS);
    };

    const refreshByIds = async (messageIds: string[]) => {
      try {
        for (let start = 0; start < messageIds.length; start += MESSAGES_BY_IDS_CHUNK) {
          const chunk = messageIds.slice(start, start + MESSAGES_BY_IDS_CHUNK);
          const fetched = await fetchMessagesByIds({
            orgId,
            channelId,
            messageIds: chunk,
            profileId: currentProfileIdRef.current,
            accountId: currentAccountIdRef.current,
            threadPreview: THREAD_PREVIEW_SIZE,
          });
          queryClient.setQueryData<MessageVM[]>(messagesKey(), (current) =>
            current ? applyRefreshedMessages(current, fetched, chunk) : current,
          );
        }
      } catch {
        // An API without by-ids (older deploy) or a network blip: fall back.
        invalidateSoon();
      }
    };
    const batcher = createRefreshBatcher({
      delayMs: REALTIME_REFRESH_DELAY_MS,
      onFlush: (messageIds) => void refreshByIds(messageIds),
    });
    // Realtime events refresh only the messages they touch.
    const incremental = () => !!orgId;

    const handleMessageRow = (
      event: 'INSERT' | 'UPDATE' | 'DELETE',
      row: RealtimeMessageRow | null | undefined,
    ) => {
      if (!incremental()) {
        invalidateSoon();
        return;
      }
      const change = resolveMessageRowChange(event, row, cachedMessages());
      if (change.kind === 'refresh') batcher.request(change.messageId);
      if (change.kind === 'remove') {
        queryClient.setQueryData<MessageVM[]>(messagesKey(), (current) =>
          removeMessagesById(current, new Set([change.messageId])),
        );
      }
    };

    /** A payload, reaction or thread change for some message in the org. */
    const handleRelatedMessage = (messageId: string | null | undefined) => {
      // Other conversations in the org share these subscriptions: skip them.
      const relatedId = resolveRelatedMessageId(messageId, cachedMessages());
      if (!relatedId) return;
      if (incremental()) batcher.request(relatedId);
      else invalidateSoon();
    };

    const ch = supabase
      .channel(`messages:${channelId}`)
      // ── Postgres changes: messages table ──
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `channel_id=eq.${channelId}`,
        },
        (payload: { new?: RealtimeMessageRow }) =>
          handleMessageRow('INSERT', payload.new),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'messages',
          filter: `channel_id=eq.${channelId}`,
        },
        (payload: { old?: RealtimeMessageRow }) =>
          handleMessageRow('DELETE', payload.old),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `channel_id=eq.${channelId}`,
        },
        (payload: { new?: RealtimeMessageRow }) =>
          handleMessageRow('UPDATE', payload.new),
      )
      // ── Postgres changes: message payloads ──
      // The API writes a message's text just after its row, so a text insert
      // re-reads a message whose first fetch may have raced it. These tables
      // have no channel_id; the org filter keeps other orgs out and
      // handleRelatedMessage drops other conversations.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'message_text',
          ...(orgId ? { filter: `org_id=eq.${orgId}` } : {}),
        },
        (payload: { new?: { message_id?: string | null } }) =>
          handleRelatedMessage(payload.new?.message_id),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'message_reactions',
          ...(orgId ? { filter: `org_id=eq.${orgId}` } : {}),
        },
        (payload: {
          eventType?: string;
          new?: { message_id?: string | null };
          old?: { message_id?: string | null };
        }) => {
          const messageId = payload.new?.message_id ?? payload.old?.message_id;
          if (messageId) {
            handleRelatedMessage(messageId);
            return;
          }
          // A removal names only the reaction row: re-check messages that
          // show reactions (one bounded request) instead of the whole window.
          if (!incremental()) {
            invalidateSoon();
            return;
          }
          messageIdsWithReactions(
            cachedMessages(),
            REACTION_REMOVAL_REFRESH_LIMIT,
          ).forEach((id) => batcher.request(id));
        },
      )
      // ── Postgres changes: threads (reply counts, first reply) ──
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'threads',
          filter: `channel_id=eq.${channelId}`,
        },
        (payload: {
          new?: { parent_message_id?: string | null };
          old?: { parent_message_id?: string | null };
        }) =>
          handleRelatedMessage(
            payload.new?.parent_message_id ?? payload.old?.parent_message_id,
          ),
      )
      // ── Broadcast: typing events (shared channel with web) ──
      .on('broadcast', { event: 'typing' }, ({ payload }: { payload: TypingPayload }) => {
        const { profileId, name, isTyping } = payload;
        if (!profileId || profileId === currentProfileIdRef.current) return;

        // Resolve display name: use name from payload if present,
        // otherwise look up from cached messages (web omits name).
        const resolveDisplayName = () => {
          if (name) return name;
          const msgs = queryClient.getQueryData<MessageVM[]>(
            queryKeys.messages(channelId, currentProfileIdRef.current),
          );
          const found = msgs?.find((m) => m.core.sender.ids.id === profileId);
          return found?.core.sender.profile.displayName ?? 'Someone';
        };

        if (isTyping === false) {
          // Explicit stop event (web sends isTyping: false)
          const t = remoteTimeoutsRef.current.get(profileId);
          if (t) clearTimeout(t);
          remoteTimeoutsRef.current.delete(profileId);
          setTypingMap((prev) => {
            const next = new Map(prev);
            next.delete(profileId);
            return next;
          });
          return;
        }

        // Typing start (isTyping: true, or legacy mobile with no isTyping field)
        const displayName = resolveDisplayName();
        setTypingMap((prev) => {
          if (prev.get(profileId) === displayName) return prev;
          const next = new Map(prev);
          next.set(profileId, displayName);
          return next;
        });

        // Reset the auto-remove timer
        const t = remoteTimeoutsRef.current.get(profileId);
        if (t) clearTimeout(t);
        const timeout = setTimeout(() => {
          setTypingMap((prev) => {
            const next = new Map(prev);
            next.delete(profileId);
            return next;
          });
          remoteTimeoutsRef.current.delete(profileId);
        }, TYPING_REMOTE_TIMEOUT_MS);
        remoteTimeoutsRef.current.set(profileId, timeout);
      });

    ch.subscribe();
    channelRef.current = ch;
    const remoteTimeouts = remoteTimeoutsRef.current;

    return () => {
      batcher.dispose();
      if (invalidateTimer) clearTimeout(invalidateTimer);
      supabase.removeChannel(ch);
      channelRef.current = null;
      remoteTimeouts.forEach((t) => clearTimeout(t));
      remoteTimeouts.clear();
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      setTypingMap(new Map());
    };
  }, [channelId, orgId, queryClient]); // currentProfileId via ref — stable without re-subscribing

  // ── Typing broadcast ──────────────────────────────────────────────────────

  /** Send a typing start/stop broadcast on the shared messages channel. */
  const sendTypingBroadcast = useCallback((isTyping: boolean) => {
    const ch = channelRef.current;
    if (!ch) return;
    void ch.send({
      type: 'broadcast',
      event: 'typing',
      payload: {
        profileId: currentProfileIdRef.current,
        name: myTypingNameRef.current,
        isTyping,
      } satisfies TypingPayload,
    });
  }, []); // refs only — no deps needed

  /** Call on each keystroke to broadcast typing start (throttled). */
  const broadcastTyping = useCallback(() => {
    if (!channelRef.current || !currentProfileIdRef.current) return;
    const now = Date.now();
    if (!isTypingRef.current || now - lastSentRef.current >= TYPING_THROTTLE_MS) {
      isTypingRef.current = true;
      lastSentRef.current = now;
      sendTypingBroadcast(true);
    }
    // Schedule an automatic stop after inactivity
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    stopTimerRef.current = setTimeout(() => {
      isTypingRef.current = false;
      sendTypingBroadcast(false);
    }, TYPING_STOP_DELAY_MS);
  }, [sendTypingBroadcast]);

  /** Call when the user sends a message or clears the input. */
  const broadcastTypingStop = useCallback(() => {
    if (stopTimerRef.current) {
      clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (isTypingRef.current) {
      isTypingRef.current = false;
      sendTypingBroadcast(false);
    }
  }, [sendTypingBroadcast]);

  const typingUsers = useMemo(() => Array.from(typingMap.values()), [typingMap]);

  // ── Load more ─────────────────────────────────────────────────────────────
  const messages = useMemo(() => query.data ?? [], [query.data]);
  const isLoadingOlderRef = useRef(false);
  const hasMoreOlderMessagesRef = useRef(true);
  // Shown as the "Load earlier messages" link. Pages are trimmed to what the
  // viewer may see after the limit, so a short page does not prove the start;
  // only an older page that comes back empty does.
  const [hasOlderMessages, setHasOlderMessages] = useState(true);

  useEffect(() => {
    hasMoreOlderMessagesRef.current = true;
    setHasOlderMessages(true);
    isLoadingOlderRef.current = false;
    loadedPagesRef.current = 1;
    setIsLoadingOlder(false);
  }, [channelId]);

  const loadMore = useCallback(async () => {
    if (
      !messages.length ||
      isLoadingOlderRef.current ||
      !hasMoreOlderMessagesRef.current
    ) {
      return false;
    }
    const oldest = messages[0];
    if (!oldest) return false;

    isLoadingOlderRef.current = true;
    setIsLoadingOlder(true);
    try {
      const olderMessages = await fetchChannelMessages(
        orgId,
        channelId,
        currentProfileId,
        currentAccountId,
        MESSAGE_PAGE_SIZE,
        oldest.core.createdAt,
        THREAD_PREVIEW_SIZE,
      );

      if (olderMessages.length === 0) {
        hasMoreOlderMessagesRef.current = false;
        setHasOlderMessages(false);
        return false;
      }

      loadedPagesRef.current += 1;
      queryClient.setQueryData(
        queryKeys.messages(channelId, currentProfileId),
        (prev: typeof messages) => {
          const existingIds = new Set((prev ?? []).map((message) => message.ids.id));
          const uniqueOlderMessages = olderMessages.filter(
            (message) => !existingIds.has(message.ids.id),
          );
          return [...uniqueOlderMessages, ...(prev ?? [])];
        },
      );
      return true;
    } finally {
      isLoadingOlderRef.current = false;
      setIsLoadingOlder(false);
    }
  }, [channelId, currentProfileId, currentAccountId, messages, orgId, queryClient]);

  const removeMessage = useCallback(
    (messageId: string) => {
      const key = queryKeys.messages(channelId, currentProfileId);
      let removedMessage: MessageVM | null = null;

      queryClient.setQueryData<MessageVM[]>(key, (current) => {
        if (!current) return current;
        removedMessage = current.find((message) => message.ids.id === messageId) ?? null;
        return current.filter((message) => message.ids.id !== messageId);
      });

      return removedMessage;
    },
    [channelId, currentProfileId, queryClient],
  );

  const restoreMessage = useCallback(
    (message: MessageVM) => {
      const key = queryKeys.messages(channelId, currentProfileId);

      queryClient.setQueryData<MessageVM[]>(key, (current) => {
        const existing = current ?? [];
        if (existing.some((item) => item.ids.id === message.ids.id)) {
          return existing;
        }
        return [...existing, message].sort(
          (a, b) =>
            new Date(a.core.createdAt).getTime() - new Date(b.core.createdAt).getTime(),
        );
      });
    },
    [channelId, currentProfileId, queryClient],
  );

  // ── Reaction toggle ───────────────────────────────────────────────────────

  /**
   * Optimistically toggles a reaction in the cache, then calls the API.
   * Falls back to invalidate on error so the UI stays correct.
   */
  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      const key = queryKeys.messages(channelId, currentProfileId);

      // Snapshot for rollback
      const previous = queryClient.getQueryData<MessageVM[]>(key);

      // Determine current reaction state before optimistic update
      const currentMsg = previous?.find((m) => m.ids.id === messageId);
      const existing = (currentMsg?.social?.reactions ?? []).find(
        (r) => r.emoji === emoji,
      );
      const reactedByMe = existing?.reactedByMe ?? false;

      // Optimistic update
      queryClient.setQueryData<MessageVM[]>(key, (msgs) => {
        if (!msgs) return msgs;
        return msgs.map((msg) => {
          if (msg.ids.id !== messageId) return msg;

          const reactions: ReactionVM[] = msg.social?.reactions ?? [];
          const existingReaction = reactions.find((r) => r.emoji === emoji);

          let nextReactions: ReactionVM[];
          if (existingReaction?.reactedByMe) {
            // Remove my reaction
            nextReactions =
              existingReaction.count <= 1
                ? reactions.filter((r) => r.emoji !== emoji)
                : reactions.map((r) =>
                    r.emoji === emoji
                      ? { ...r, count: r.count - 1, reactedByMe: false }
                      : r,
                  );
          } else if (existingReaction) {
            // Add my reaction to an existing emoji group (others reacted, I haven't yet)
            nextReactions = reactions.map((r) =>
              r.emoji === emoji ? { ...r, count: r.count + 1, reactedByMe: true } : r,
            );
          } else {
            // New emoji — toggle on
            nextReactions = [
              ...reactions,
              { emoji, count: 1, reactedByMe: true, sampleUserIds: [currentAccountId] },
            ];
          }

          return { ...msg, social: { ...msg.social, reactions: nextReactions } };
        });
      });

      try {
        await apiToggleReaction(
          messageId,
          currentAccountId,
          currentProfileId,
          emoji,
          orgId,
          reactedByMe,
        );
      } catch {
        // Roll back on error
        queryClient.setQueryData(key, previous);
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
    [channelId, currentAccountId, currentProfileId, orgId, queryClient],
  );

  return {
    ...query,
    data: mergedMessages,
    addOptimisticMessage,
    dropOptimisticMessage,
    sendingMessageIds,
    loadMore,
    isLoadingOlder,
    hasOlderMessages,
    toggleReaction,
    typingUsers,
    broadcastTyping,
    broadcastTypingStop,
    removeMessage,
    restoreMessage,
  };
}
