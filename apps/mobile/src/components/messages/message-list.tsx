import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ListScrollAnchorContext, type ListScrollAnchor } from './list-scroll-anchor';
import { useDelayedFlag } from '@/hooks/use-delayed-flag';
import { OlderMessagesSkeleton } from './message-skeletons';
import type { ThreadReplyReveal } from '@/hooks/use-thread-reply-reveal';
import {
  useCollapsibleHeaderScroll,
  type CollapsibleHeaderController,
} from '@/hooks/use-collapsible-header';
import { View, Text, FlatList, Animated, StyleSheet, AppState } from 'react-native';
import { GraduationCap, LifeBuoy, MessageSquare } from 'lucide-react-native';
import { isOutsideMessageAudience } from '@iconicedu/utils';
import type { MessageVM } from '@iconicedu/shared-types';
import type { MessageAudienceParticipant } from './message-visibility';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';
import { MessageItem } from './message-item';
import { usePullToRefreshIndicator } from '@/hooks/use-pull-to-refresh-indicator';
import { computeMessageGroupPositions } from './message-grouping';
import { PendingMessageRow, type PendingUpload } from './pending-message-row';

// ─── Date grouping helpers ────────────────────────────────────────────────────

function getDateKey(iso: string): string {
  return new Date(iso).toDateString(); // e.g. "Sun Dec 22 2025"
}

function formatDateHeader(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';

  const diffDays = Math.floor((today.getTime() - d.getTime()) / 86_400_000);
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], {
    month: 'long',
    day: 'numeric',
    year: diffDays > 365 ? 'numeric' : undefined,
  });
}

// ─── List item types ──────────────────────────────────────────────────────────

type DateSeparatorItem = { _type: 'date-separator'; dateKey: string; label: string };
type UnreadSeparatorItem = { _type: 'unread-separator'; count?: number };
type MessageListItem = MessageVM | DateSeparatorItem | UnreadSeparatorItem;
export {
  MESSAGE_GROUP_MAX_SPAN_MINUTES,
  MESSAGE_GROUP_WINDOW_MINUTES,
  areMessagesInSameVisualGroup,
  computeMessageGroupPositions,
} from './message-grouping';

function findUnreadStartMessageId(input: {
  messages: MessageVM[];
  lastReadMessageId?: string | null;
  lastReadAt?: string | null;
  unreadCount?: number;
  currentProfileId?: string;
  manuallyUnreadFromMessageId?: string | null;
}): string | null {
  const {
    messages,
    lastReadMessageId,
    lastReadAt,
    unreadCount,
    currentProfileId,
    manuallyUnreadFromMessageId,
  } = input;
  const normalizedUnreadCount = Math.max(0, unreadCount ?? 0);
  if (messages.length === 0) return null;

  const findIncomingId = (startIndex: number): string | null => {
    for (let index = startIndex; index < messages.length; index += 1) {
      const message = messages[index];
      if (!currentProfileId || message.core.sender.ids.id !== currentProfileId) {
        return message.ids.id;
      }
    }
    return null;
  };

  // A manual "mark unread" carries an explicit anchor — the message the user
  // selected — which takes priority over the read-position heuristics below.
  // Those all walk forward from lastReadMessageId/lastReadAt, which manual
  // unread never moves, so they'd otherwise find nothing to show.
  if (manuallyUnreadFromMessageId) {
    const anchorIndex = messages.findIndex(
      (message) => message.ids.id === manuallyUnreadFromMessageId,
    );
    if (anchorIndex >= 0) return manuallyUnreadFromMessageId;
  }

  if (lastReadMessageId) {
    const lastReadIndex = messages.findIndex(
      (message) => message.ids.id === lastReadMessageId,
    );
    if (lastReadIndex >= 0) {
      return findIncomingId(lastReadIndex + 1);
    }
  }

  if (lastReadAt) {
    const lastReadAtTime = new Date(lastReadAt).getTime();
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const createdAtTime = new Date(messages[index].core.createdAt).getTime();
      if (createdAtTime <= lastReadAtTime) {
        return findIncomingId(index + 1);
      }
    }
    return findIncomingId(0);
  }

  if (normalizedUnreadCount <= 0) return null;
  const fallbackStartIndex = Math.max(0, messages.length - normalizedUnreadCount);
  return findIncomingId(fallbackStartIndex);
}

export function findLatestUnreadIncomingMessageId(input: {
  messages: MessageVM[];
  lastReadMessageId?: string | null;
  lastReadAt?: string | null;
  unreadCount?: number;
  currentProfileId?: string;
  manuallyUnreadFromMessageId?: string | null;
}): string | null {
  const unreadStartMessageId = findUnreadStartMessageId(input);
  if (!unreadStartMessageId) {
    return null;
  }

  const unreadStartIndex = input.messages.findIndex(
    (message) => message.ids.id === unreadStartMessageId,
  );
  if (unreadStartIndex < 0) {
    return null;
  }

  for (let index = input.messages.length - 1; index >= unreadStartIndex; index -= 1) {
    const message = input.messages[index];
    if (
      !input.currentProfileId ||
      message.core.sender.ids.id !== input.currentProfileId
    ) {
      return message.ids.id;
    }
  }

  return null;
}

export function buildListData(
  messages: MessageVM[],
  options?: {
    unreadAnchorMessageId?: string | null;
    unreadCount?: number;
  },
): MessageListItem[] {
  // Messages arrive oldest-first; the FlatList is inverted so it renders
  // newest at the bottom. We insert date separators between groups.
  const items: MessageListItem[] = [];
  let lastDateKey = '';
  const unreadAnchorMessageId = options?.unreadAnchorMessageId ?? null;

  for (const msg of messages) {
    const key = getDateKey(msg.core.createdAt);
    if (key !== lastDateKey) {
      items.push({
        _type: 'date-separator',
        dateKey: key,
        label: formatDateHeader(msg.core.createdAt),
      });
      lastDateKey = key;
    }
    if (unreadAnchorMessageId && msg.ids.id === unreadAnchorMessageId) {
      items.push({
        _type: 'unread-separator',
        count: options?.unreadCount,
      });
    }
    items.push(msg);
  }

  return items;
}

function isDateSeparator(item: MessageListItem): item is DateSeparatorItem {
  return '_type' in item && item._type === 'date-separator';
}

function isUnreadSeparator(item: MessageListItem): item is UnreadSeparatorItem {
  return '_type' in item && item._type === 'unread-separator';
}

// ─── Date Separator ───────────────────────────────────────────────────────────

function DateSeparator({ label, colors }: { label: string; colors: AppColors }) {
  return (
    <View style={sepStyles.row}>
      <View style={[sepStyles.line, { backgroundColor: colors.border }]} />
      <Text
        style={[
          sepStyles.label,
          { color: colors.textMuted, backgroundColor: colors.pageBg },
        ]}
      >
        {label}
      </Text>
      <View style={[sepStyles.line, { backgroundColor: colors.border }]} />
    </View>
  );
}

const sepStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 12,
    paddingHorizontal: 16,
    gap: 8,
  },
  line: { flex: 1, height: 1 },
  label: { fontSize: 13, fontWeight: '600', paddingHorizontal: 8 },
});

function UnreadSeparator({ count, colors }: { count?: number; colors: AppColors }) {
  const label = count && count > 0 ? `New messages (${count})` : 'New messages';
  return (
    <View style={unreadStyles.row}>
      <View style={[unreadStyles.line, { backgroundColor: colors.border }]} />
      <View
        style={[
          unreadStyles.badge,
          {
            borderColor: colors.border,
            backgroundColor: colors.inputBg,
          },
        ]}
      >
        <Text style={[unreadStyles.label, { color: colors.textMuted }]}>{label}</Text>
      </View>
      <View style={[unreadStyles.line, { backgroundColor: colors.border }]} />
    </View>
  );
}

const unreadStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 12,
    paddingHorizontal: 16,
    gap: 8,
  },
  line: { flex: 1, height: 1 },
  badge: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
});

// ─── Skeleton loader ──────────────────────────────────────────────────────────

// Matches the visual structure of MessageItem rows so the loading state
// occupies the same space as real messages.
const SKELETON_ROWS: ReadonlyArray<{
  isOwn: boolean;
  isGroupStart: boolean;
  bubbleWidth: string; // % of content column
  lines: number;
  nameWidth?: number; // px — only for group-start other rows
}> = [
  // Group 1 — other (3 messages)
  { isOwn: false, isGroupStart: true, bubbleWidth: '72%', lines: 1, nameWidth: 88 },
  { isOwn: false, isGroupStart: false, bubbleWidth: '55%', lines: 1 },
  { isOwn: false, isGroupStart: false, bubbleWidth: '78%', lines: 2 },
  // Group 2 — own (2 messages)
  { isOwn: true, isGroupStart: true, bubbleWidth: '42%', lines: 1 },
  { isOwn: true, isGroupStart: false, bubbleWidth: '60%', lines: 1 },
  // Group 3 — other (3 messages)
  { isOwn: false, isGroupStart: true, bubbleWidth: '65%', lines: 1, nameWidth: 76 },
  { isOwn: false, isGroupStart: false, bubbleWidth: '48%', lines: 1 },
  { isOwn: false, isGroupStart: false, bubbleWidth: '50%', lines: 1 },
  // Group 4 — own (1 message)
  { isOwn: true, isGroupStart: true, bubbleWidth: '36%', lines: 1 },
];

// Single-line bubble height = paddingVertical × 2 + lineHeight = 10 + 10 + 22 = 42
const BUBBLE_LINE_HEIGHT = 22;
const BUBBLE_PADDING_VERTICAL = 10;

function MessageListSkeleton({ colors }: { colors: AppColors }) {
  const opacity = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.5,
          duration: 650,
          useNativeDriver: true,
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [opacity]);

  const bg = colors.border;

  return (
    <View style={skelStyles.container}>
      {SKELETON_ROWS.map((row, i) => {
        const bubbleHeight = BUBBLE_PADDING_VERTICAL * 2 + BUBBLE_LINE_HEIGHT * row.lines;
        return (
          <View
            key={i}
            style={[
              skelStyles.row,
              row.isOwn && skelStyles.rowOwn,
              row.isGroupStart && skelStyles.rowGroupStart,
            ]}
          >
            {/* Avatar slot — always 36px wide to match MessageItem layout */}
            <View style={skelStyles.avatarSlot}>
              {row.isGroupStart && !row.isOwn && (
                <Animated.View
                  style={[skelStyles.avatar, { backgroundColor: bg, opacity }]}
                />
              )}
            </View>

            {/* Content column */}
            <View style={[skelStyles.contentCol, row.isOwn && skelStyles.contentColOwn]}>
              {/* Name bar — group-start incoming messages only */}
              {row.isGroupStart && !row.isOwn && (
                <Animated.View
                  style={[
                    skelStyles.nameBar,
                    { backgroundColor: bg, opacity, width: row.nameWidth ?? 88 },
                  ]}
                />
              )}

              {/* Bubble placeholder */}
              <Animated.View
                style={[
                  skelStyles.bubble,
                  {
                    backgroundColor: bg,
                    opacity,
                    width: row.bubbleWidth as `${number}%`,
                    height: bubbleHeight,
                  },
                ]}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

const skelStyles = StyleSheet.create({
  // Flush to the bottom of the container — messages stack upward like the real list
  container: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingVertical: 8,
  },
  // Mirror MessageItem row styles exactly
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 3,
    gap: 8,
  },
  rowOwn: { flexDirection: 'row-reverse' },
  rowGroupStart: { paddingTop: 12 },
  // Avatar slot: same 36px reserved width as in MessageItem
  avatarSlot: { width: 36, flexShrink: 0, alignItems: 'center' },
  avatar: { width: 36, height: 36, borderRadius: 18 },
  // Content column mirrors MessageItem contentCol / contentColOwn
  contentCol: { flex: 1, alignItems: 'flex-start', gap: 2 },
  contentColOwn: { alignItems: 'flex-end' },
  // Name bar: height matches senderName fontSize (14)
  nameBar: { height: 14, borderRadius: 7, marginBottom: 0 },
  // Bubble: borderRadius matches MessageItem bubble (18)
  bubble: { borderRadius: 18 },
});

// ─── Props ────────────────────────────────────────────────────────────────────

export type MessageListProps = {
  messages: MessageVM[];
  channelId?: string;
  currentProfileId: string;
  currentAccountId?: string;
  audienceParticipants?: MessageAudienceParticipant[];
  onLoadMore?: () => boolean | void | Promise<boolean | void>;
  loading?: boolean;
  /** Older messages are loading (scrolled to the top). */
  loadingOlder?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void | Promise<unknown>;
  onMessageLongPress?: (message: MessageVM) => void;
  onReactionToggle?: (messageId: string, emoji: string) => void;
  onThreadOpen?: (message: MessageVM) => void;
  onProfilePress?: (user: MessageVM['core']['sender']) => void;
  /** Optimistic pending uploads — appear at the bottom while upload is in flight. */
  pendingUploads?: PendingUpload[];
  /** Called when the user taps "retry" on a failed upload row. */
  onRetryUpload?: (pendingId: string) => void;
  isReadOnly?: boolean;
  onUnreadViewed?: (lastReadMessageId: string) => void;
  isScreenActive?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: 'message-square' | 'life-buoy' | 'graduation-cap';
  lastReadMessageId?: string | null;
  lastReadAt?: string | null;
  unreadCount?: number;
  /** Anchor set by an explicit "mark unread" — takes priority over the read-position heuristics. */
  manuallyUnreadFromMessageId?: string | null;
  onSendAnnotation?: (attachment: import('./attachment-sheet').AttachmentPayload) => void;
  messageUiThemeKey?: 'classic' | 'feed';
  /** Gated by `enableMessagePinning` — ids of currently-pinned messages, for the pin indicator. */
  pinnedMessageIds?: Set<string>;
  /**
   * Gated by `enableMessageSearch` — set from a tapped search result to both
   * visually highlight that message and (classic theme only) scroll it into
   * view. Calls `onScrollToMessageResult(false)` and leaves the list
   * untouched if the message isn't in the currently-loaded page.
   */
  highlightMessageId?: string | null;
  onScrollToMessageResult?: (found: boolean) => void;
  /**
   * Gated by `enableThreadReplyFocus`: threads with unread replies open on
   * their own and tag the new replies.
   */
  enableThreadReplyFocus?: boolean;
  /** From a thread-reply notification: the thread to open and scroll to. */
  focusThreadId?: string | null;
  /** From a thread-reply notification: the reply to highlight in that thread. */
  focusReplyId?: string | null;
  /** The thread the viewer is replying to: open it and bring it into view. */
  revealThreadReply?: ThreadReplyReveal | null;
  /**
   * Collapsible overlay header (classroom hero header): the list drives its
   * collapse on the UI thread while the user scrolls.
   */
  collapsibleHeader?: CollapsibleHeaderController;
  /** Space reserved above the content for a header that overlays the list. */
  contentInsetTop?: number;
};

/** The top-level message that owns `threadId`, if it is in the loaded page. */
export function findThreadParentMessageId(
  messages: MessageVM[],
  threadId?: string | null,
): string | null {
  if (!threadId) return null;
  const parent = messages.find((message) => {
    const thread = message.social?.thread;
    if (!thread || thread.ids.id !== threadId) return false;
    const parentId = thread.parent?.messageId;
    return !parentId || parentId === message.ids.id;
  });
  return parent?.ids.id ?? null;
}

const REPLY_HIGHLIGHT_DURATION_MS = 1600;
/** Threads show their latest replies inline until the reader closes them. */
const THREADS_OPEN_BY_DEFAULT = true;

// ─── Component ────────────────────────────────────────────────────────────────

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  channelId,
  currentProfileId,
  currentAccountId,
  audienceParticipants,
  onLoadMore,
  loading = false,
  refreshing = false,
  onRefresh,
  onMessageLongPress,
  onReactionToggle,
  onThreadOpen,
  onProfilePress,
  pendingUploads: allPendingUploads,
  loadingOlder = false,
  onRetryUpload,
  isReadOnly,
  onUnreadViewed,
  isScreenActive = true,
  emptyTitle,
  emptyDescription,
  emptyIcon,
  lastReadMessageId,
  lastReadAt,
  unreadCount,
  manuallyUnreadFromMessageId,
  onSendAnnotation,
  messageUiThemeKey = 'classic',
  pinnedMessageIds,
  highlightMessageId,
  onScrollToMessageResult,
  enableThreadReplyFocus = false,
  focusThreadId = null,
  focusReplyId = null,
  revealThreadReply = null,
  collapsibleHeader,
  contentInsetTop = 0,
}) => {
  const flatListRef = useRef<FlatList>(null);
  const headerScroll = useCollapsibleHeaderScroll(collapsibleHeader, { inverted: true });
  const attachHeaderScroll = headerScroll.attach;
  const setListRef = useCallback(
    (node: FlatList | null) => {
      flatListRef.current = node;
      attachHeaderScroll(node);
    },
    [attachHeaderScroll],
  );
  const focusParentMessageId = useMemo(
    () =>
      enableThreadReplyFocus ? findThreadParentMessageId(messages, focusThreadId) : null,
    [enableThreadReplyFocus, messages, focusThreadId],
  );
  const scrolledFocusKeyRef = useRef<string | null>(null);
  // A thread reply shows in its thread while it sends (pending row there), so
  // only a failed one — which needs the retry affordance — appears here.
  const pendingUploads = useMemo(
    () =>
      allPendingUploads?.filter((pending) => !pending.threadParentId || pending.failed),
    [allPendingUploads],
  );
  // Skeleton (not a spinner), and only for loads slow enough to notice: a
  // short conversation asks for older messages at once and gets none back.
  const showOlderSkeleton = useDelayedFlag(loadingOlder);
  // Threads start open on their latest replies. Cells unmount when scrolled
  // far away, so the list remembers each thread the reader opened or closed
  // and restores that when it scrolls back into view.
  const threadExpandedByIdRef = useRef<Map<string, boolean>>(new Map());
  useEffect(() => {
    threadExpandedByIdRef.current = new Map();
  }, [channelId]);
  const handleThreadExpandedChange = useCallback(
    (messageId: string, expanded: boolean) => {
      threadExpandedByIdRef.current.set(messageId, expanded);
    },
    [],
  );
  const { colors } = useTheme();
  const isNearBottomRef = useRef(true);
  const lastNotifiedReadIdRef = useRef<string | null>(null);
  // Background refetches (realtime reactions, sends, replies) must not show the
  // pull-to-refresh spinner or the list jumps on every event.
  const pullToRefresh = usePullToRefreshIndicator(refreshing, onRefresh);
  const scrollOffsetRef = useRef(0);
  const contentHeightRef = useRef(0);
  const reactionStartContentHeightRef = useRef(0);
  const preserveOffsetAfterReactionRef = useRef(false);
  const headerScrollRef = headerScroll.animatedRef;
  const scrollAnchor = useMemo<ListScrollAnchor>(
    () => ({
      scrollRef: headerScrollRef,
      getScrollOffset: () => scrollOffsetRef.current,
      measureViewportBottom: (callback) => {
        const list = flatListRef.current as unknown as {
          getNativeScrollRef?: () => {
            measureInWindow?: (
              cb: (x: number, y: number, width: number, height: number) => void,
            ) => void;
          } | null;
        } | null;
        const native = list?.getNativeScrollRef?.();
        if (!native?.measureInWindow) return;
        native.measureInWindow((_x, y, _width, height) => callback(y + height, height));
      },
    }),
    [headerScrollRef],
  );
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Build items newest-first so inverted FlatList renders newest at the bottom
  const unreadAnchorMessageId = useMemo(
    () =>
      findUnreadStartMessageId({
        messages,
        lastReadMessageId,
        lastReadAt,
        unreadCount,
        currentProfileId,
        manuallyUnreadFromMessageId,
      }),
    [
      messages,
      lastReadMessageId,
      lastReadAt,
      unreadCount,
      currentProfileId,
      manuallyUnreadFromMessageId,
    ],
  );
  const listData = useMemo(
    () =>
      [
        ...buildListData(messages, {
          unreadAnchorMessageId,
          unreadCount,
        }),
      ].reverse(),
    [messages, unreadAnchorMessageId, unreadCount],
  );
  // What sits at the visual bottom. Only a change here (a new message or
  // pending row) should pull the list down; a thread expanding or a reaction
  // pill appearing also grows the content but must not move the list.
  const bottomContentKey = `${messages[messages.length - 1]?.ids.id ?? ''}:${
    pendingUploads?.length ?? 0
  }`;
  const bottomContentKeyRef = useRef(bottomContentKey);
  const groupPositions = useMemo(
    () =>
      computeMessageGroupPositions(messages, {
        breakBeforeMessageId: unreadAnchorMessageId,
        breakAfterThreadParents: true,
      }),
    [messages, unreadAnchorMessageId],
  );
  const latestIncomingMessageId = useMemo(
    () =>
      findLatestUnreadIncomingMessageId({
        messages,
        lastReadMessageId,
        lastReadAt,
        unreadCount,
        currentProfileId,
        manuallyUnreadFromMessageId,
      }),
    [
      messages,
      lastReadMessageId,
      lastReadAt,
      unreadCount,
      currentProfileId,
      manuallyUnreadFromMessageId,
    ],
  );

  const maybeMarkUnreadAsViewed = useCallback(() => {
    if (!onUnreadViewed || !latestIncomingMessageId || !isScreenActive || isReadOnly) {
      return;
    }
    if (!isNearBottomRef.current) {
      return;
    }
    if (AppState.currentState !== 'active') {
      return;
    }
    if (lastNotifiedReadIdRef.current === latestIncomingMessageId) {
      return;
    }
    lastNotifiedReadIdRef.current = latestIncomingMessageId;
    onUnreadViewed(latestIncomingMessageId);
  }, [isReadOnly, isScreenActive, latestIncomingMessageId, onUnreadViewed]);

  // Scroll to the newest message (offset 0 in an inverted list = visual bottom)
  // when a new message is appended. Loading older messages prepends to the front
  // and leaves messages[last].id unchanged, so those don't trigger a scroll.
  const lastMessageIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const newLast = messages[messages.length - 1];
    const newLastId = newLast?.ids.id;
    // Follow new messages only when already at the bottom or when it's the
    // viewer's own send; someone else's message must not yank a reader who
    // has scrolled up.
    const isOwnSend =
      !!currentProfileId && newLast?.core.sender.ids.id === currentProfileId;
    if (
      newLastId &&
      newLastId !== lastMessageIdRef.current &&
      (isNearBottomRef.current || isOwnSend)
    ) {
      requestAnimationFrame(() => {
        flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
      });
    }
    lastMessageIdRef.current = newLastId;
    maybeMarkUnreadAsViewed();
  }, [messages, maybeMarkUnreadAsViewed, currentProfileId]);

  useEffect(() => {
    maybeMarkUnreadAsViewed();
  }, [maybeMarkUnreadAsViewed]);

  // ── Search-result navigation (issue #264 P2) ──────────────────────────────
  // Scrolls to a message tapped from search, if it's in the currently-loaded
  // page. `onScrollToIndexFailed` covers the case where FlatList hasn't yet
  // measured that far (common right after mount) by retrying once.
  useEffect(() => {
    if (!highlightMessageId) return;
    const index = listData.findIndex(
      (item) =>
        !isDateSeparator(item) &&
        !isUnreadSeparator(item) &&
        item.ids.id === highlightMessageId,
    );
    if (index < 0) {
      onScrollToMessageResult?.(false);
      return;
    }
    requestAnimationFrame(() => {
      try {
        flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      } catch {
        // handled by onScrollToIndexFailed below
      }
    });
    onScrollToMessageResult?.(true);
  }, [highlightMessageId, listData, onScrollToMessageResult]);

  // Bring a notification's thread into view once, when its parent is loaded.
  useEffect(() => {
    if (!focusParentMessageId) return;
    const focusKey = `${focusThreadId}:${focusReplyId ?? ''}`;
    if (scrolledFocusKeyRef.current === focusKey) return;
    const index = listData.findIndex(
      (item) =>
        !isDateSeparator(item) &&
        !isUnreadSeparator(item) &&
        item.ids.id === focusParentMessageId,
    );
    if (index < 0) return;
    scrolledFocusKeyRef.current = focusKey;
    requestAnimationFrame(() => {
      try {
        // viewPosition 1 keeps the parent near the top of the inverted list, so
        // the replies that open below it stay on screen.
        flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 1 });
      } catch {
        // handled by onScrollToIndexFailed
      }
    });
  }, [focusParentMessageId, focusThreadId, focusReplyId, listData]);

  // After replying in a thread, keep it open and scroll so its newest replies
  // sit just above the composer (offset 0 is the visual bottom when inverted).
  const scrolledRevealKeyRef = useRef<number | null>(null);
  useEffect(() => {
    if (!revealThreadReply || revealThreadReply.status === 'failed') return;
    threadExpandedByIdRef.current.set(revealThreadReply.messageId, true);
    if (scrolledRevealKeyRef.current === revealThreadReply.key) return;
    const index = listData.findIndex(
      (item) =>
        !isDateSeparator(item) &&
        !isUnreadSeparator(item) &&
        item.ids.id === revealThreadReply.messageId,
    );
    if (index < 0) return;
    scrolledRevealKeyRef.current = revealThreadReply.key;
    requestAnimationFrame(() => {
      try {
        flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 });
      } catch {
        // handled by onScrollToIndexFailed
      }
    });
  }, [revealThreadReply, listData]);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      // Standard FlatList workaround: scroll to an estimated offset first,
      // then retry the precise scrollToIndex once layout has caught up.
      flatListRef.current?.scrollToOffset({
        offset: info.averageItemLength * info.index,
        animated: false,
      });
      setTimeout(() => {
        flatListRef.current?.scrollToIndex({
          index: info.index,
          animated: true,
          viewPosition: 0.5,
        });
      }, 100);
    },
    [],
  );

  const handleReactionToggle = useCallback(
    (messageId: string, emoji: string) => {
      preserveOffsetAfterReactionRef.current = true;
      reactionStartContentHeightRef.current = contentHeightRef.current;
      onReactionToggle?.(messageId, emoji);
    },
    [onReactionToggle],
  );

  // Tapping a "reply to" quote block scrolls to / highlights the original
  // message when it's still loaded. When it isn't (paginated away, deleted,
  // etc.) this is a silent no-op — no crash, no error state.
  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
    };
  }, []);

  const handleReplyReferencePress = useCallback(
    (messageId: string) => {
      const index = listData.findIndex(
        (entry) =>
          !isDateSeparator(entry) &&
          !isUnreadSeparator(entry) &&
          entry.ids.id === messageId,
      );
      if (index < 0) return;

      try {
        flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      } catch {
        // best-effort — an unmeasured index just won't animate-scroll
      }

      if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
      setHighlightedMessageId(messageId);
      highlightTimeoutRef.current = setTimeout(() => {
        setHighlightedMessageId(null);
      }, REPLY_HIGHLIGHT_DURATION_MS);
    },
    [listData],
  );

  const renderItem = useCallback(
    ({ item }: { item: MessageListItem }) => {
      if (isDateSeparator(item)) {
        return <DateSeparator label={item.label} colors={colors} />;
      }
      if (isUnreadSeparator(item)) {
        return <UnreadSeparator count={item.count} colors={colors} />;
      }

      const isOwn = item.core.sender.ids.id === currentProfileId;
      const isStaffReview = isOutsideMessageAudience({
        visibility: item.core.visibility,
        senderProfileId: item.core.sender.ids.id,
        viewerProfileId: currentProfileId,
      });

      // Grouping rules live in message-grouping.ts (sender + time window +
      // max span + same day + no quote, and the unread divider breaks groups).
      const groupPosition = groupPositions.get(item.ids.id);
      const isGroupStart = groupPosition?.isGroupStart ?? true;
      const isGroupEnd = groupPosition?.isGroupEnd ?? true;
      return (
        <MessageItem
          message={item}
          channelId={channelId}
          isOwn={isOwn}
          isGroupStart={isGroupStart}
          showActionControls={isGroupEnd}
          colors={colors}
          onLongPress={onMessageLongPress}
          onReactionToggle={handleReactionToggle}
          onThreadOpen={onThreadOpen}
          onProfilePress={onProfilePress}
          currentProfileId={currentProfileId}
          currentAccountId={currentAccountId}
          audienceParticipants={audienceParticipants}
          isReadOnly={isReadOnly || isStaffReview}
          onSendAnnotation={onSendAnnotation}
          messageUiThemeKey={messageUiThemeKey}
          isPinned={pinnedMessageIds?.has(item.ids.id) ?? false}
          onReplyReferencePress={handleReplyReferencePress}
          isHighlighted={
            (!!highlightMessageId && item.ids.id === highlightMessageId) ||
            highlightedMessageId === item.ids.id
          }
          enableThreadReplyFocus={enableThreadReplyFocus}
          isFocusedThread={focusParentMessageId === item.ids.id}
          focusReplyId={focusParentMessageId === item.ids.id ? focusReplyId : null}
          threadInitiallyExpanded={
            threadExpandedByIdRef.current.get(item.ids.id) ?? THREADS_OPEN_BY_DEFAULT
          }
          threadReveal={
            revealThreadReply?.messageId === item.ids.id ? revealThreadReply : null
          }
          onThreadExpandedChange={handleThreadExpandedChange}
        />
      );
    },
    [
      currentProfileId,
      currentAccountId,
      audienceParticipants,
      channelId,
      groupPositions,
      colors,
      onMessageLongPress,
      handleReactionToggle,
      onThreadOpen,
      onProfilePress,
      isReadOnly,
      onSendAnnotation,
      messageUiThemeKey,
      pinnedMessageIds,
      highlightMessageId,
      handleReplyReferencePress,
      highlightedMessageId,
      enableThreadReplyFocus,
      focusParentMessageId,
      focusReplyId,
      revealThreadReply,
      handleThreadExpandedChange,
    ],
  );

  const keyExtractor = useCallback((item: MessageListItem) => {
    if (isDateSeparator(item)) return `sep-${item.dateKey}`;
    if (isUnreadSeparator(item)) return `unread-${item.count ?? 'marker'}`;
    return item.ids.id;
  }, []);

  // Show skeleton on initial load (no messages yet), empty state otherwise
  const isInitialLoading = loading && listData.length === 0;

  const isEmpty =
    !loading && listData.length === 0 && !(pendingUploads && pendingUploads.length);

  const emptyIconNode: ReactNode =
    emptyIcon === 'life-buoy' ? (
      <LifeBuoy size={28} color={colors.teal} />
    ) : emptyIcon === 'graduation-cap' ? (
      <GraduationCap size={28} color={colors.teal} />
    ) : (
      <MessageSquare size={28} color={colors.teal} />
    );

  if (isInitialLoading) {
    return (
      <View style={{ flex: 1, paddingTop: contentInsetTop }}>
        <MessageListSkeleton colors={colors} />
      </View>
    );
  }

  if (isEmpty) {
    return (
      <View style={[emptyStyles.wrap, { paddingTop: contentInsetTop }]}>
        <View style={[emptyStyles.iconWrap, { backgroundColor: colors.inputBg }]}>
          {emptyIconNode}
        </View>
        <Text style={[emptyStyles.title, { color: colors.text }]}>
          {emptyTitle ?? 'Start the conversation'}
        </Text>
        <Text style={[emptyStyles.description, { color: colors.textMuted }]}>
          {emptyDescription ??
            'Share a welcome message, lesson update, or question to begin the discussion.'}
        </Text>
      </View>
    );
  }

  return (
    <ListScrollAnchorContext.Provider value={scrollAnchor}>
      <FlatList
        ref={setListRef}
        data={listData}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        inverted
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingVertical: 8, flexGrow: 1 }}
        onRefresh={pullToRefresh.onRefresh}
        refreshing={pullToRefresh.refreshing}
        onEndReached={onLoadMore}
        onEndReachedThreshold={0.3}
        onScrollToIndexFailed={handleScrollToIndexFailed}
        onScroll={(event) => {
          const offsetY = event.nativeEvent.contentOffset.y;
          scrollOffsetRef.current = offsetY;
          isNearBottomRef.current = offsetY <= 40;
          maybeMarkUnreadAsViewed();
        }}
        // Every frame while the header follows the scroll (its UI-thread listener uses the same events).
        scrollEventThrottle={headerScroll.enabled ? 16 : 120}
        onContentSizeChange={(_, contentHeight) => {
          if (preserveOffsetAfterReactionRef.current) {
            preserveOffsetAfterReactionRef.current = false;
            const offset = scrollOffsetRef.current;
            const previousContentHeight = reactionStartContentHeightRef.current;
            contentHeightRef.current = contentHeight;
            requestAnimationFrame(() => {
              flatListRef.current?.scrollToOffset({
                offset: Math.max(0, offset),
                animated: false,
              });
            });
            if (isNearBottomRef.current && contentHeight > previousContentHeight) {
              requestAnimationFrame(() => {
                flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
              });
            }
            return;
          }

          const previousContentHeight = contentHeightRef.current;
          contentHeightRef.current = contentHeight;
          const bottomChanged = bottomContentKeyRef.current !== bottomContentKey;
          bottomContentKeyRef.current = bottomContentKey;
          if (
            bottomChanged &&
            isNearBottomRef.current &&
            contentHeight > previousContentHeight
          ) {
            requestAnimationFrame(() => {
              flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
            });
          }
        }}
        // In an inverted FlatList, ListHeaderComponent renders at the VISUAL BOTTOM —
        // perfect for pending uploads that appear just above the input bar.
        ListHeaderComponent={
          pendingUploads && pendingUploads.length > 0 ? (
            <View>
              {pendingUploads.map((p) => (
                <PendingMessageRow
                  key={p.id}
                  pending={p}
                  colors={colors}
                  onRetry={() => onRetryUpload?.(p.id)}
                />
              ))}
            </View>
          ) : null
        }
        // …and ListFooterComponent at the VISUAL TOP: reserve the overlay header's space there.
        ListFooterComponent={
          showOlderSkeleton || contentInsetTop ? (
            <View style={{ paddingTop: contentInsetTop }}>
              {showOlderSkeleton ? <OlderMessagesSkeleton colors={colors} /> : null}
            </View>
          ) : null
        }
      />
    </ListScrollAnchorContext.Provider>
  );
};

const emptyStyles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  description: {
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
  },
});
