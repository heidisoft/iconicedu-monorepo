import { getFeedMessageBubbleClassName } from './feed-message-bubble.styles';
import { getFeedRoleIcon, getFeedRoleLabel } from './feed-message-role';
import { MessageManagementMenu } from './message-management-menu';
import {
  useRef,
  useEffect,
  useImperativeHandle,
  forwardRef,
  useMemo,
  useCallback,
  useState,
  Fragment,
  type ReactNode,
} from 'react';
import {
  selectVisibleInlineReplies,
  ThreadBranch,
  type ThreadBranchGeometry,
} from '@iconicedu/ui-web/components/messages/shared/thread-branch';
import { MessageItem } from '@iconicedu/ui-web/components/messages/message-item';
import { EmptyMessagesState } from '@iconicedu/ui-web/components/messages/empty-state';
import { ReactionBar } from '@iconicedu/ui-web/components/messages/shared/reaction-bar';
import type {
  ISODateTime,
  MessageUiThemeKeyVM,
  MessageVM,
  ThreadVM,
  UserProfileVM,
  UUID,
} from '@iconicedu/shared-types';
import { ScrollArea } from '@iconicedu/ui-web/ui/scroll-area';
import {
  formatDateHeader,
  formatFeedDate,
  formatTime,
} from '@iconicedu/ui-web/lib/message-utils';
import {
  findLatestUnreadIncomingMessageId,
  findUnreadAnchorMessageId,
} from '@iconicedu/ui-web/components/messages/unread-indicator.utils';
import {
  AvatarWithStatus,
  getAvatarLocationLabel,
  getAvatarRoleLabel,
} from '@iconicedu/ui-web/components/shared/avatar-with-status';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { Button } from '@iconicedu/ui-web/ui/button';
import { Input } from '@iconicedu/ui-web/ui/input';
import { EmojiPicker } from '@iconicedu/ui-web/components/messages/emoji-picker';
import { Bookmark, Loader2, MessageCircleReply, Reply, SmilePlus } from 'lucide-react';
import {
  buildThreadRepliesByParent,
  getInlineReplyPreview,
} from '@iconicedu/ui-web/components/messages/message-list.inline-thread.utils';
import { shouldHideMessageQuickActions } from '@iconicedu/ui-web/components/messages/message-action-visibility.utils';
import {
  useOptionalMessagesState,
  type MessageActionState,
} from '@iconicedu/ui-web/components/messages/context/messages-state-provider';
import { useUnreadIndicator } from '@iconicedu/ui-web/components/messages/hooks/use-unread-indicator';
import { UnreadDivider } from '@iconicedu/ui-web/components/messages/shared/unread-divider';
import { VisibilityBadge } from '@iconicedu/ui-web/components/messages/shared/visibility-badge';
import {
  FOCUS_REPLY_HIGHLIGHT_MS,
  isNewInlineReply,
  resolveThreadAutoOpenKey,
} from '@iconicedu/ui-web/components/messages/thread-reply-focus.utils';

interface MessageListProps {
  messages: MessageVM[];
  emptyStateTitle?: string;
  emptyStateDescription?: React.ReactNode;
  emptyStateIcon?: React.ReactNode;
  emptyStateStarterAction?: {
    label: string;
    onClick: () => void;
  };
  threadMessagesSource?: MessageVM[];
  onOpenThread: (thread: ThreadVM, parentMessage: MessageVM) => void | Promise<void>;
  /** `false` when it was refused, so the text is kept. */
  onSendThreadReply?: (
    parentMessage: MessageVM,
    thread: ThreadVM,
    content: string,
  ) => void | false | Promise<void | false>;
  onProfileClick: (userId: string) => void;
  onToggleReaction?: (
    messageId: string,
    emoji: string,
    source?: 'bar' | 'picker',
  ) => void;
  onToggleSaved?: (messageId: string) => void;
  onToggleHidden?: (messageId: string) => void;
  onDelete?: (messageId: string) => void;
  onRetrySend?: (messageId: string) => void;
  onEditFailedSend?: (messageId: string) => void;
  onDiscardFailedSend?: (messageId: string) => void;
  getMessageActionState?: (messageId: string) => MessageActionState | undefined;
  currentUserId?: string;
  currentUserProfile?: UserProfileVM | null;
  currentUserCanDeleteAnyMessages?: boolean;
  currentUserCanPinMessages?: boolean;
  pinnedMessageIds?: ReadonlySet<string>;
  pinningMessageIds?: ReadonlySet<string>;
  onTogglePinned?: (messageId: string) => void;
  isReadOnly?: boolean;
  lastReadMessageId?: UUID;
  lastReadAt?: ISODateTime;
  initialScrollToBottom?: boolean;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => Promise<boolean> | boolean;
  onUnreadViewed?: (lastReadMessageId: UUID) => void;
  messageUiThemeKey?: MessageUiThemeKeyVM;
  /**
   * Gated by `enableThreadReplyFocus`: threads with unread replies open on
   * their own, and the replies that were new are tagged "New".
   */
  enableThreadReplyFocus?: boolean;
  /** From a thread-reply link (`?thread=`): the thread to open and scroll to. */
  focusThreadId?: string | null;
  /** From a thread-reply link (`?message=`): the reply to highlight. */
  focusReplyId?: string | null;
}

/**
 * Inline threads (classic and feed) show their latest replies with "View N
 * earlier replies", hanging off a thread line with a curved branch into each
 * reply's avatar.
 */
const FEED_INLINE_THREAD_GEOMETRY: ThreadBranchGeometry = { lineX: 12, gutter: 32 };
const CLASSIC_INLINE_THREAD_GEOMETRY: ThreadBranchGeometry = { lineX: 10, gutter: 28 };

export interface MessageListRef {
  scrollToMessage: (messageId: string) => void;
}

function findInlineUnreadStartIndex(input: {
  replies: MessageVM[];
  lastReadMessageId?: UUID;
  unreadCount?: number;
  currentUserId?: UUID;
}): number {
  const { replies, lastReadMessageId, unreadCount, currentUserId } = input;
  const normalizedUnreadCount = Math.max(0, unreadCount ?? 0);
  if (replies.length === 0) {
    return -1;
  }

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

  if (normalizedUnreadCount <= 0) {
    return -1;
  }

  const fallbackStartIndex = Math.max(0, replies.length - normalizedUnreadCount);
  return findIncomingIndex(fallbackStartIndex);
}

const MESSAGE_GROUP_WINDOW_MINUTES = 5;

function getVisibilityGroupKey(message: MessageVM): string {
  const visibility = message.core.visibility;
  if (visibility.type === 'specific-users') {
    return `${visibility.type}:${[...visibility.userIds].sort().join(',')}`;
  }
  return visibility.type;
}

export function areMessagesInSameVisualGroup(
  olderMessage: MessageVM,
  newerMessage: MessageVM,
): boolean {
  const timeDiffMinutes =
    (new Date(newerMessage.core.createdAt).getTime() -
      new Date(olderMessage.core.createdAt).getTime()) /
    60_000;

  return (
    olderMessage.core.sender.ids.id === newerMessage.core.sender.ids.id &&
    timeDiffMinutes >= 0 &&
    timeDiffMinutes <= MESSAGE_GROUP_WINDOW_MINUTES &&
    getVisibilityGroupKey(olderMessage) === getVisibilityGroupKey(newerMessage)
  );
}

export function buildVisualMessageGroups(messages: MessageVM[]): MessageVM[][] {
  return messages.reduce<MessageVM[][]>((groups, message) => {
    const previousGroup = groups[groups.length - 1];
    const previousMessage = previousGroup?.[previousGroup.length - 1] ?? null;

    if (
      previousGroup &&
      previousMessage &&
      areMessagesInSameVisualGroup(previousMessage, message)
    ) {
      previousGroup.push(message);
      return groups;
    }

    groups.push([message]);
    return groups;
  }, []);
}

export const MessageList = forwardRef<MessageListRef, MessageListProps>(
  (
    {
      messages,
      emptyStateTitle = 'No messages yet',
      emptyStateDescription = 'Looks like you have not started a conversation yet.',
      emptyStateIcon,
      emptyStateStarterAction,
      threadMessagesSource,
      onOpenThread,
      onSendThreadReply,
      onProfileClick,
      onToggleReaction,
      onToggleSaved,
      onToggleHidden,
      onDelete,
      onRetrySend,
      onEditFailedSend,
      onDiscardFailedSend,
      getMessageActionState,
      currentUserId,
      currentUserProfile,
      currentUserCanDeleteAnyMessages = false,
      currentUserCanPinMessages = false,
      pinnedMessageIds,
      pinningMessageIds,
      onTogglePinned,
      isReadOnly = false,
      lastReadMessageId,
      lastReadAt,
      initialScrollToBottom = false,
      hasMore = false,
      isLoadingMore = false,
      onLoadMore,
      onUnreadViewed,
      messageUiThemeKey = 'classic',
      enableThreadReplyFocus = false,
      focusThreadId = null,
      focusReplyId = null,
    },
    ref,
  ) => {
    // Replies and reactions can each be off in a channel people still take part in.
    const access = useOptionalMessagesState()?.access;
    const isReplyClosed = isReadOnly || access?.canReply === false;
    const isReactionClosed = isReadOnly || access?.canReact === false;
    const bottomRef = useRef<HTMLDivElement>(null);
    const scrollAreaRootRef = useRef<HTMLDivElement>(null);
    const isLoadingMoreRef = useRef(false);
    const didInitialScrollRef = useRef(false);
    const latestMessageIdRef = useRef<string | undefined>(
      messages[messages.length - 1]?.ids.id,
    );
    const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
    const isNearBottomRef = useRef(false);
    const lastNotifiedReadIdRef = useRef<UUID | null>(null);
    const pendingInlineReplyScrollParentRef = useRef<UUID | null>(null);
    const [expandedThreadsByParent, setExpandedThreadsByParent] = useState<
      Record<UUID, boolean>
    >({});
    // Inline thread preview: threads whose earlier replies the reader revealed.
    const [showAllRepliesByParent, setShowAllRepliesByParent] = useState<
      Record<UUID, boolean>
    >({});
    const [openedThreadByParent, setOpenedThreadByParent] = useState<
      Record<UUID, ThreadVM>
    >({});
    const [draftByParent, setDraftByParent] = useState<Record<UUID, string>>({});
    const [loadingThreadsByParent, setLoadingThreadsByParent] = useState<
      Record<UUID, boolean>
    >({});
    const [sendingReplyByParent, setSendingReplyByParent] = useState<
      Record<UUID, boolean>
    >({});
    const currentUserComposerProfile = useMemo(() => {
      if (currentUserProfile) return currentUserProfile;
      if (!currentUserId) return null;
      return (
        [...messages, ...(threadMessagesSource ?? [])].find(
          (message) => message.core.sender.ids.id === currentUserId,
        )?.core.sender ?? null
      );
    }, [currentUserId, currentUserProfile, messages, threadMessagesSource]);
    const currentUserComposerName = currentUserComposerProfile
      ? getProfileDisplayName(currentUserComposerProfile.profile)
      : 'You';

    useImperativeHandle(ref, () => ({
      scrollToMessage: (messageId: string) => {
        const messageElement = messageRefs.current.get(messageId);
        if (messageElement) {
          messageElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
          messageElement.classList.add('ring-2', 'ring-primary', 'ring-offset-2');
          setTimeout(() => {
            messageElement.classList.remove('ring-2', 'ring-primary', 'ring-offset-2');
          }, 2000);
        }
      },
    }));

    useEffect(() => {
      const latestMessageId = messages[messages.length - 1]?.ids.id;
      if (latestMessageId && latestMessageId !== latestMessageIdRef.current) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      }
      latestMessageIdRef.current = latestMessageId;
    }, [messages]);

    useEffect(() => {
      if (
        !initialScrollToBottom ||
        didInitialScrollRef.current ||
        messages.length === 0
      ) {
        return;
      }
      didInitialScrollRef.current = true;
      window.requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'auto' });
      });
    }, [initialScrollToBottom, messages.length]);

    useEffect(() => {
      isLoadingMoreRef.current = isLoadingMore;
    }, [isLoadingMore]);

    const sortedMessages = useMemo(
      () =>
        [...messages].sort(
          (a, b) =>
            new Date(a.core.createdAt).getTime() - new Date(b.core.createdAt).getTime(),
        ),
      [messages],
    );

    const sortedThreadSourceMessages = useMemo(
      () =>
        [...(threadMessagesSource ?? messages)].sort(
          (a, b) =>
            new Date(a.core.createdAt).getTime() - new Date(b.core.createdAt).getTime(),
        ),
      [messages, threadMessagesSource],
    );

    const unreadAnchorMessageId = useMemo(
      () =>
        findUnreadAnchorMessageId({
          sortedMessages,
          lastReadMessageId,
          lastReadAt,
          currentUserId,
        }),
      [sortedMessages, lastReadMessageId, lastReadAt, currentUserId],
    );
    const latestUnreadIncomingMessageId = useMemo(
      () =>
        findLatestUnreadIncomingMessageId({
          sortedMessages,
          lastReadMessageId,
          lastReadAt,
          currentUserId,
        }),
      [sortedMessages, lastReadMessageId, lastReadAt, currentUserId],
    );
    const { dismissedUnreadAnchorId, isUnreadDividerDismissing, dismissUnreadDivider } =
      useUnreadIndicator({ unreadAnchorMessageId });

    const isViewportNearBottom = useCallback((viewport: HTMLDivElement | null) => {
      if (!viewport) {
        return false;
      }
      const remaining =
        viewport.scrollHeight - (viewport.scrollTop + viewport.clientHeight);
      return remaining <= 40;
    }, []);

    const maybeMarkVisibleIncomingAsViewed = useCallback(() => {
      if (!onUnreadViewed || !latestUnreadIncomingMessageId) {
        return;
      }
      if (!isNearBottomRef.current) {
        return;
      }
      if (typeof document !== 'undefined') {
        if (document.visibilityState !== 'visible') {
          return;
        }
        if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
          return;
        }
      }
      if (lastNotifiedReadIdRef.current === latestUnreadIncomingMessageId) {
        return;
      }
      lastNotifiedReadIdRef.current = latestUnreadIncomingMessageId;
      onUnreadViewed(latestUnreadIncomingMessageId);

      if (
        unreadAnchorMessageId &&
        dismissedUnreadAnchorId !== unreadAnchorMessageId &&
        !isUnreadDividerDismissing
      ) {
        dismissUnreadDivider();
      }
    }, [
      latestUnreadIncomingMessageId,
      onUnreadViewed,
      unreadAnchorMessageId,
      dismissedUnreadAnchorId,
      isUnreadDividerDismissing,
      dismissUnreadDivider,
    ]);

    useEffect(() => {
      if (!latestUnreadIncomingMessageId) {
        lastNotifiedReadIdRef.current = null;
      }
    }, [latestUnreadIncomingMessageId]);

    useEffect(() => {
      const viewport = scrollAreaRootRef.current?.querySelector(
        '[data-slot="scroll-area-viewport"]',
      ) as HTMLDivElement | null;
      if (!viewport) {
        return;
      }
      isNearBottomRef.current = isViewportNearBottom(viewport);
      maybeMarkVisibleIncomingAsViewed();
    }, [messages.length, isViewportNearBottom, maybeMarkVisibleIncomingAsViewed]);

    useEffect(() => {
      const root = scrollAreaRootRef.current;
      if (!root || !onLoadMore || !hasMore) {
        return;
      }
      const viewport = root.querySelector(
        '[data-slot="scroll-area-viewport"]',
      ) as HTMLDivElement | null;
      if (!viewport) {
        return;
      }

      const maybeLoadMore = async () => {
        isNearBottomRef.current = isViewportNearBottom(viewport);
        maybeMarkVisibleIncomingAsViewed();
        if (viewport.scrollTop > 40 || isLoadingMoreRef.current) {
          return;
        }
        const previousHeight = viewport.scrollHeight;
        const previousTop = viewport.scrollTop;
        isLoadingMoreRef.current = true;
        const loaded = await onLoadMore();
        window.requestAnimationFrame(() => {
          if (!loaded) {
            isLoadingMoreRef.current = false;
            return;
          }
          const nextHeight = viewport.scrollHeight;
          viewport.scrollTop = previousTop + (nextHeight - previousHeight);
          isLoadingMoreRef.current = false;
        });
      };

      const onScroll = () => {
        void maybeLoadMore();
      };
      viewport.addEventListener('scroll', onScroll);
      return () => {
        viewport.removeEventListener('scroll', onScroll);
      };
    }, [hasMore, onLoadMore, isViewportNearBottom, maybeMarkVisibleIncomingAsViewed]);

    useEffect(() => {
      const viewport = scrollAreaRootRef.current?.querySelector(
        '[data-slot="scroll-area-viewport"]',
      ) as HTMLDivElement | null;
      if (!viewport) {
        return;
      }
      const handleWindowStateChange = () => {
        isNearBottomRef.current = isViewportNearBottom(viewport);
        maybeMarkVisibleIncomingAsViewed();
      };
      window.addEventListener('focus', handleWindowStateChange);
      document.addEventListener('visibilitychange', handleWindowStateChange);
      return () => {
        window.removeEventListener('focus', handleWindowStateChange);
        document.removeEventListener('visibilitychange', handleWindowStateChange);
      };
    }, [isViewportNearBottom, maybeMarkVisibleIncomingAsViewed]);

    const groupedMessages = useMemo(() => {
      const groups: { date: string; messages: MessageVM[] }[] = [];
      let currentDate = '';

      sortedMessages.forEach((message) => {
        const messageDate = formatDateHeader(message.core.createdAt);
        if (messageDate !== currentDate) {
          currentDate = messageDate;
          groups.push({ date: messageDate, messages: [message] });
        } else {
          groups[groups.length - 1].messages.push(message);
        }
      });

      return groups;
    }, [sortedMessages]);

    const threadRepliesByParent = useMemo(
      () => buildThreadRepliesByParent(sortedThreadSourceMessages),
      [sortedThreadSourceMessages],
    );

    const ensureExpandedThreadVisible = useCallback((parentId: UUID) => {
      window.requestAnimationFrame(() => {
        const messageElement = messageRefs.current.get(parentId);
        const scrollViewport = scrollAreaRootRef.current?.querySelector(
          '[data-slot="scroll-area-viewport"]',
        ) as HTMLDivElement | null;

        if (!messageElement || !scrollViewport) {
          return;
        }

        const messageRect = messageElement.getBoundingClientRect();
        const viewportRect = scrollViewport.getBoundingClientRect();
        const composerClearancePx = 120;
        const visibleBottom = viewportRect.bottom - composerClearancePx;
        const overflowPx = messageRect.bottom - visibleBottom;

        if (overflowPx <= 0) {
          return;
        }

        const nextTop = scrollViewport.scrollTop + overflowPx + 16;
        if (typeof scrollViewport.scrollTo === 'function') {
          scrollViewport.scrollTo({
            top: nextTop,
            behavior: 'smooth',
          });
          return;
        }

        scrollViewport.scrollTop = nextTop;
      });
    }, []);

    const scrollExpandedThreadToTop = useCallback((parentId: UUID) => {
      window.requestAnimationFrame(() => {
        const messageElement = messageRefs.current.get(parentId);
        const scrollViewport = scrollAreaRootRef.current?.querySelector(
          '[data-slot="scroll-area-viewport"]',
        ) as HTMLDivElement | null;

        if (!messageElement || !scrollViewport) {
          return;
        }

        const messageRect = messageElement.getBoundingClientRect();
        const viewportRect = scrollViewport.getBoundingClientRect();
        const offsetTop = messageRect.top - viewportRect.top - 16;
        const nextTop = Math.max(0, scrollViewport.scrollTop + offsetTop);

        if (typeof scrollViewport.scrollTo === 'function') {
          scrollViewport.scrollTo({
            top: nextTop,
            behavior: 'smooth',
          });
          return;
        }

        scrollViewport.scrollTop = nextTop;
      });
    }, []);

    const openingThreadsRef = useRef<Set<UUID>>(new Set());
    const openInlineThread = useCallback(
      async (
        thread: ThreadVM,
        parentMessage: MessageVM,
        options: { keepScroll?: boolean; auto?: boolean } = {},
      ) => {
        const parentId = thread.parent.messageId ?? parentMessage.ids.id;
        // Opening on its own (by default, unread replies, a notification link)
        // can be asked for twice in one render; load the thread once. A reader's
        // click always goes through.
        if (options.auto && openingThreadsRef.current.has(parentId)) return;
        openingThreadsRef.current.add(parentId);
        // The snapshot keeps the read position from when the thread opened, so
        // the unread divider (or "New" tags) survive it being marked read.
        setOpenedThreadByParent((prev) => ({ ...prev, [parentId]: thread }));
        setExpandedThreadsByParent((prev) => ({
          ...prev,
          [parentId]: true,
        }));
        if (!options.keepScroll) ensureExpandedThreadVisible(parentId);
        setLoadingThreadsByParent((prev) => ({ ...prev, [parentId]: true }));
        try {
          await onOpenThread(thread, parentMessage);
        } finally {
          openingThreadsRef.current.delete(parentId);
          setLoadingThreadsByParent((prev) => ({ ...prev, [parentId]: false }));
          if (!options.keepScroll) ensureExpandedThreadVisible(parentId);
        }
      },
      [ensureExpandedThreadVisible, onOpenThread],
    );

    // Threads open by default on their latest replies. The reply box shows only
    // in a thread the reader opened or is replying to, not in every open thread.
    const [composerOpenByParent, setComposerOpenByParent] = useState<
      Record<UUID, boolean>
    >({});
    const collapsedByReaderRef = useRef<Set<UUID>>(new Set());
    const defaultOpenedRef = useRef<Set<UUID>>(new Set());
    const composerInputRefs = useRef<Map<UUID, HTMLInputElement>>(new Map());
    const [composerFocusRequest, setComposerFocusRequest] = useState<{
      parentId: UUID;
      key: number;
    } | null>(null);

    const handleThreadIndicatorClick = useCallback(
      async (thread: ThreadVM, parentMessage: MessageVM) => {
        const parentId = thread.parent.messageId ?? parentMessage.ids.id;
        if (expandedThreadsByParent[parentId]) {
          collapsedByReaderRef.current.add(parentId);
          setExpandedThreadsByParent((prev) => ({
            ...prev,
            [parentId]: false,
          }));
          setComposerOpenByParent((prev) => ({ ...prev, [parentId]: false }));
          return;
        }
        collapsedByReaderRef.current.delete(parentId);
        setComposerOpenByParent((prev) => ({ ...prev, [parentId]: true }));
        await openInlineThread(thread, parentMessage);
      },
      [expandedThreadsByParent, openInlineThread],
    );

    /** The reply button beside the replies pill: open the thread and focus its reply box. */
    const handleReplyInThread = useCallback(
      (thread: ThreadVM, parentMessage: MessageVM) => {
        const parentId = thread.parent.messageId ?? parentMessage.ids.id;
        collapsedByReaderRef.current.delete(parentId);
        setComposerOpenByParent((prev) => ({ ...prev, [parentId]: true }));
        setComposerFocusRequest((prev) => ({ parentId, key: (prev?.key ?? 0) + 1 }));
        if (!expandedThreadsByParent[parentId]) {
          void openInlineThread(thread, parentMessage);
        }
      },
      [expandedThreadsByParent, openInlineThread],
    );

    useEffect(() => {
      if (!composerFocusRequest) return;
      window.requestAnimationFrame(() => {
        composerInputRefs.current.get(composerFocusRequest.parentId)?.focus();
      });
    }, [composerFocusRequest, composerOpenByParent]);

    const setComposerInputRef = useCallback(
      (parentId: UUID) => (element: HTMLInputElement | null) => {
        if (element) composerInputRefs.current.set(parentId, element);
        else composerInputRefs.current.delete(parentId);
      },
      [],
    );

    // Open every thread on its latest replies once, without moving the list.
    // A thread the reader closed stays closed.
    useEffect(() => {
      for (const message of sortedMessages) {
        const thread = message.social.thread;
        const parentId = message.ids.id;
        if (
          !thread ||
          thread.parent.messageId !== parentId ||
          (thread.stats?.messageCount ?? 0) <= 0 ||
          defaultOpenedRef.current.has(parentId) ||
          collapsedByReaderRef.current.has(parentId) ||
          expandedThreadsByParent[parentId]
        ) {
          continue;
        }
        defaultOpenedRef.current.add(parentId);
        void openInlineThread(thread, message, { keepScroll: true, auto: true });
      }
    }, [expandedThreadsByParent, openInlineThread, sortedMessages]);

    // Gated by `enableThreadReplyFocus`: open threads with unread replies, and
    // the thread a notification link points at. Each trigger opens a thread
    // once; collapsing keeps it closed until the next reply or link.
    const autoOpenedKeyByParentRef = useRef<Map<UUID, string>>(new Map());
    const replyRefs = useRef<Map<string, HTMLDivElement>>(new Map());
    const [highlightedReplyId, setHighlightedReplyId] = useState<string | null>(null);
    const pendingFocusRef = useRef<{ parentId: UUID; replyId: string | null } | null>(
      null,
    );
    useEffect(() => {
      if (!enableThreadReplyFocus) return;
      for (const message of sortedMessages) {
        const key = resolveThreadAutoOpenKey({
          enabled: enableThreadReplyFocus,
          message,
          focusThreadId,
          focusReplyId,
        });
        const parentId = message.ids.id;
        if (!key || autoOpenedKeyByParentRef.current.get(parentId) === key) continue;
        autoOpenedKeyByParentRef.current.set(parentId, key);
        const isFocus = key.startsWith('focus:');
        if (isFocus) {
          pendingFocusRef.current = { parentId, replyId: focusReplyId };
          setHighlightedReplyId(focusReplyId);
        }
        if (expandedThreadsByParent[parentId]) continue;
        void openInlineThread(message.social.thread!, message, {
          keepScroll: isFocus,
          auto: true,
        });
      }
    }, [
      enableThreadReplyFocus,
      expandedThreadsByParent,
      focusReplyId,
      focusThreadId,
      openInlineThread,
      sortedMessages,
    ]);

    // Bring the linked reply (or its thread) into view once it has rendered.
    useEffect(() => {
      const pending = pendingFocusRef.current;
      if (
        !pending ||
        !expandedThreadsByParent[pending.parentId] ||
        loadingThreadsByParent[pending.parentId]
      ) {
        return;
      }
      const replyElement = pending.replyId
        ? replyRefs.current.get(pending.replyId)
        : null;
      const replyIsLoaded = Boolean(
        pending.replyId &&
        threadRepliesByParent
          .get(pending.parentId)
          ?.some((reply) => reply.ids.id === pending.replyId),
      );
      if (replyIsLoaded && !replyElement) return; // not rendered yet
      pendingFocusRef.current = null;
      window.requestAnimationFrame(() => {
        if (replyElement) {
          replyElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          scrollExpandedThreadToTop(pending.parentId);
        }
      });
    }, [
      expandedThreadsByParent,
      loadingThreadsByParent,
      scrollExpandedThreadToTop,
      threadRepliesByParent,
    ]);

    useEffect(() => {
      if (!highlightedReplyId) return;
      const timer = window.setTimeout(
        () => setHighlightedReplyId(null),
        FOCUS_REPLY_HIGHLIGHT_MS,
      );
      return () => window.clearTimeout(timer);
    }, [highlightedReplyId]);

    const getReplyFocusProps = (replyId: string) => ({
      ref: (element: HTMLDivElement | null) => {
        if (element) replyRefs.current.set(replyId, element);
        else replyRefs.current.delete(replyId);
      },
      ...(enableThreadReplyFocus
        ? {
            'data-thread-reply-id': replyId,
            'data-highlighted': highlightedReplyId === replyId ? 'true' : undefined,
            className: cn(
              'rounded-lg transition-colors duration-500',
              highlightedReplyId === replyId && 'bg-primary/10 ring-1 ring-primary/30',
            ),
          }
        : {}),
    });

    const renderNewReplyBadge = (show: boolean) =>
      show ? (
        <span
          data-testid="inline-reply-new-badge"
          className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none text-primary"
        >
          New
        </span>
      ) : null;

    const handleThreadDraftChange = useCallback((parentId: UUID, value: string) => {
      setDraftByParent((prev) => ({ ...prev, [parentId]: value }));
    }, []);

    const handleSendInlineReply = useCallback(
      async (parentMessage: MessageVM, thread: ThreadVM) => {
        const parentId = parentMessage.ids.id;
        const content = (draftByParent[parentId] ?? '').trim();
        if (!content) return;
        setSendingReplyByParent((prev) => ({ ...prev, [parentId]: true }));
        try {
          const sent = await onSendThreadReply?.(parentMessage, thread, content);
          if (sent === false) return;
          setDraftByParent((prev) => ({ ...prev, [parentId]: '' }));
          pendingInlineReplyScrollParentRef.current = parentId;
        } finally {
          setSendingReplyByParent((prev) => ({ ...prev, [parentId]: false }));
        }
      },
      [draftByParent, onSendThreadReply],
    );

    useEffect(() => {
      const pendingParentId = pendingInlineReplyScrollParentRef.current;
      if (!pendingParentId || !expandedThreadsByParent[pendingParentId]) {
        return;
      }

      pendingInlineReplyScrollParentRef.current = null;
      scrollExpandedThreadToTop(pendingParentId);
    }, [expandedThreadsByParent, scrollExpandedThreadToTop, sortedThreadSourceMessages]);

    /**
     * Inline threads: the replies a thread shows, the "View N earlier replies"
     * control above them, and the thread-line wrapper for each row (the unread
     * divider sits on the line above its reply).
     */
    const getInlineThreadPreview = (
      parentId: UUID,
      replies: MessageVM[],
      unreadStartIndex: number,
    ) => {
      return selectVisibleInlineReplies({
        replies,
        expanded: Boolean(showAllRepliesByParent[parentId]),
        mustShowReplyIds: [
          unreadStartIndex >= 0 ? replies[unreadStartIndex]?.ids.id : null,
          highlightedReplyId,
        ],
      });
    };

    const renderViewEarlierReplies = (
      parentId: UUID,
      hiddenCount: number,
      geometry: ThreadBranchGeometry,
    ) => {
      if (hiddenCount <= 0) return null;
      const label = `View ${hiddenCount} earlier ${hiddenCount === 1 ? 'reply' : 'replies'}`;
      return (
        <ThreadBranch kind="pass" continues geometry={geometry}>
          <button
            type="button"
            data-testid="thread-view-earlier"
            onClick={() =>
              setShowAllRepliesByParent((prev) => ({ ...prev, [parentId]: true }))
            }
            className="pb-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            {label}
          </button>
        </ThreadBranch>
      );
    };

    const wrapInlineThreadRow = (
      key: string,
      node: ReactNode,
      options: {
        visibleIndex: number;
        visibleCount: number;
        geometry: ThreadBranchGeometry;
        avatarSize: number;
        unreadDivider: ReactNode;
      },
    ) => {
      const rowGap = 10;
      return (
        <Fragment key={key}>
          {options.unreadDivider ? (
            <ThreadBranch kind="pass" continues geometry={options.geometry}>
              {options.unreadDivider}
            </ThreadBranch>
          ) : null}
          <ThreadBranch
            kind="branch"
            continues={options.visibleIndex < options.visibleCount - 1}
            geometry={options.geometry}
            paddingTop={rowGap}
            branchY={rowGap + options.avatarSize / 2}
          >
            {node}
          </ThreadBranch>
        </Fragment>
      );
    };

    /**
     * One inline thread reply, laid out like mobile: avatar, then a header
     * (name, time, save, more) above a bubble that holds only the text, with
     * reactions, add-emoji and reply controls under the bubble.
     */
    const renderInlineReply = ({
      reply,
      replyIndex,
      unreadStartIndex,
      parentMessage,
      thread,
      variant,
    }: {
      reply: MessageVM;
      replyIndex: number;
      unreadStartIndex: number;
      parentMessage: MessageVM;
      thread: ThreadVM | null | undefined;
      variant: 'feed' | 'classic';
    }) => {
      const senderName = getProfileDisplayName(reply.core.sender.profile);
      const isOwnReply = currentUserId === reply.core.sender.ids.id;
      const shouldHideQuickActions = shouldHideMessageQuickActions(reply);
      const replyActionState = getMessageActionState?.(reply.ids.id);
      const isSavingReply = Boolean(replyActionState?.isSaving);
      const isAddingReactionReply = Boolean(replyActionState?.isAddingReaction);
      const pendingReplyReactionEmojis = replyActionState?.pendingReactionEmojis ?? [];
      const managementMenuProps = {
        message: reply,
        currentUserId,
        canDeleteAnyMessages: currentUserCanDeleteAnyMessages,
        isReadOnly,
        actionState: replyActionState,
        onToggleSaved: () => onToggleSaved?.(reply.ids.id),
        onToggleHidden: () => onToggleHidden?.(reply.ids.id),
        onDelete: () => onDelete?.(reply.ids.id),
        canPinMessages: currentUserCanPinMessages,
        isPinned: pinnedMessageIds?.has(reply.ids.id) ?? false,
        isPinning: pinningMessageIds?.has(reply.ids.id) ?? false,
        onTogglePinned: () => onTogglePinned?.(reply.ids.id),
        feed: variant === 'feed',
      };
      const controlClass = 'h-7 w-7 rounded-full';

      return (
        <div key={reply.ids.id} {...getReplyFocusProps(reply.ids.id)}>
          <div className="flex w-full items-start gap-3">
            <AvatarWithStatus
              accountId={reply.core.sender.ids.accountId}
              profileId={reply.core.sender.ids.id}
              name={senderName}
              avatar={reply.core.sender.profile.avatar}
              presence={reply.core.sender.presence}
              themeKey={reply.core.sender.ui?.themeKey}
              roleLabel={getAvatarRoleLabel(reply.core.sender.kind)}
              timezone={reply.core.sender.prefs?.timezone ?? null}
              locationLabel={getAvatarLocationLabel(reply.core.sender.location)}
              about={reply.core.sender.profile.bio ?? null}
              sizeClassName={cn(
                'rounded-full',
                variant === 'feed' ? 'h-8 w-8' : 'h-7 w-7',
              )}
              // 10px with its 2px ring: visible without crowding the 32-36px avatar.
              statusClassName="bottom-0 right-0 h-2.5 w-2.5"
              fallbackClassName="text-xs"
              onProfileClick={() => onProfileClick(reply.core.sender.ids.id)}
            />
            <div className="min-w-0 flex-1">
              <div
                className="flex min-h-7 items-center gap-2"
                data-testid="inline-reply-header"
              >
                <span className="min-w-0 truncate text-sm font-semibold leading-tight text-foreground">
                  {isOwnReply ? 'You' : senderName}
                </span>
                {renderNewReplyBadge(
                  isNewInlineReply({
                    enabled: enableThreadReplyFocus,
                    replyIndex,
                    unreadStartIndex,
                    isOwnReply,
                  }),
                )}
                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                  <span className="mr-1 whitespace-nowrap text-xs leading-none text-muted-foreground">
                    {formatTime(reply.core.createdAt)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    disabled={isReadOnly || isSavingReply}
                    onClick={() => onToggleSaved?.(reply.ids.id)}
                    aria-label={reply.state?.isSaved ? 'Unsave message' : 'Save message'}
                  >
                    {isSavingReply ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Bookmark
                        className={cn(
                          'h-3.5 w-3.5',
                          reply.state?.isSaved && 'fill-current',
                        )}
                      />
                    )}
                  </Button>
                  <MessageManagementMenu {...managementMenuProps} />
                </div>
              </div>
              <MessageManagementMenu {...managementMenuProps}>
                <div
                  data-testid="inline-reply-bubble"
                  className={cn('mt-1 w-full', getFeedMessageBubbleClassName(isOwnReply))}
                >
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-left text-[15px] leading-5 text-foreground">
                    {getInlineReplyPreview(reply)}
                  </p>
                </div>
              </MessageManagementMenu>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <div className={cn(isReactionClosed && 'pointer-events-none opacity-60')}>
                  <ReactionBar
                    reactions={reply.social.reactions}
                    pendingEmojis={pendingReplyReactionEmojis}
                    size="compact"
                    onToggleReaction={
                      isReactionClosed
                        ? undefined
                        : (emoji) => onToggleReaction?.(reply.ids.id, emoji, 'bar')
                    }
                  />
                </div>
                {!shouldHideQuickActions ? (
                  isReactionClosed ? (
                    <Button
                      variant="outline"
                      size="icon"
                      disabled
                      className={controlClass}
                      aria-label="Add emoji"
                    >
                      <SmilePlus className="h-4 w-4" />
                    </Button>
                  ) : (
                    <EmojiPicker
                      onEmojiSelect={(emoji) =>
                        onToggleReaction?.(reply.ids.id, emoji, 'picker')
                      }
                    >
                      <Button
                        variant="outline"
                        size="icon"
                        disabled={isAddingReactionReply}
                        className={controlClass}
                        aria-label="Add emoji"
                      >
                        {isAddingReactionReply ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <SmilePlus className="h-4 w-4" />
                        )}
                      </Button>
                    </EmojiPicker>
                  )
                ) : null}
                {!isReplyClosed && thread ? (
                  <Button
                    variant="outline"
                    size="icon"
                    className={controlClass}
                    onClick={() => handleReplyInThread(thread, parentMessage)}
                    aria-label="Reply in thread"
                  >
                    <Reply className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      );
    };

    const renderFeedMessageNode = (
      message: MessageVM,
      feedGroupPosition: 'single' | 'first' | 'middle' | 'last',
      showActionControls: boolean,
    ) => {
      const inlineThread = openedThreadByParent[message.ids.id] ?? message.social.thread;
      const isInlineThreadExpanded =
        Boolean(inlineThread) && Boolean(expandedThreadsByParent[message.ids.id]);
      const inlineReplies = threadRepliesByParent.get(message.ids.id) ?? [];
      const inlineUnreadCount = Math.max(0, inlineThread?.readState?.unreadCount ?? 0);
      const inlineUnreadStartIndex = findInlineUnreadStartIndex({
        replies: inlineReplies,
        lastReadMessageId: inlineThread?.readState?.lastReadMessageId,
        unreadCount: inlineThread?.readState?.unreadCount,
        currentUserId,
      });
      const feedInlineThreadContent = isInlineThreadExpanded ? (
        <div
          className={cn('pb-1', 'animate-in fade-in-0 slide-in-from-top-1 duration-200')}
        >
          {loadingThreadsByParent[message.ids.id] && (
            <div className="inline-flex items-center gap-2 rounded-full bg-muted/50 px-3 py-1 text-xs text-muted-foreground">
              <span className="h-2 w-2 animate-pulse rounded-full bg-muted-foreground/70" />
              Loading replies...
            </div>
          )}
          {(() => {
            const inlinePreview = getInlineThreadPreview(
              message.ids.id,
              inlineReplies,
              inlineUnreadStartIndex,
            );
            return (
              <>
                {renderViewEarlierReplies(
                  message.ids.id,
                  inlinePreview.hiddenCount,
                  FEED_INLINE_THREAD_GEOMETRY,
                )}
                {inlinePreview.visible.map(
                  (reply, visibleIndex, visibleInlineReplies) => {
                    const replyIndex = visibleIndex + inlinePreview.hiddenCount;
                    return wrapInlineThreadRow(
                      reply.ids.id,
                      renderInlineReply({
                        reply,
                        replyIndex,
                        unreadStartIndex: inlineUnreadStartIndex,
                        parentMessage: message,
                        thread: inlineThread,
                        variant: 'feed',
                      }),
                      {
                        visibleIndex,
                        visibleCount: visibleInlineReplies.length,
                        geometry: FEED_INLINE_THREAD_GEOMETRY,
                        avatarSize: 32,
                        unreadDivider:
                          !enableThreadReplyFocus &&
                          inlineUnreadStartIndex === replyIndex ? (
                            <UnreadDivider
                              count={
                                inlineUnreadCount > 0 ? inlineUnreadCount : undefined
                              }
                              className="my-2"
                            />
                          ) : null,
                      },
                    );
                  },
                )}
              </>
            );
          })()}
          {!isReplyClosed && inlineThread && composerOpenByParent[message.ids.id] ? (
            <form
              className="pt-1"
              style={{ paddingLeft: FEED_INLINE_THREAD_GEOMETRY.gutter, paddingTop: 12 }}
              onSubmit={(event) => {
                event.preventDefault();
                void handleSendInlineReply(message, inlineThread);
              }}
            >
              <div className="flex w-full items-start gap-2.5 pt-1">
                {currentUserComposerProfile ? (
                  <AvatarWithStatus
                    accountId={currentUserComposerProfile.ids.accountId}
                    profileId={currentUserComposerProfile.ids.id}
                    name={currentUserComposerName}
                    avatar={currentUserComposerProfile.profile.avatar}
                    presence={currentUserComposerProfile.presence}
                    themeKey={currentUserComposerProfile.ui?.themeKey}
                    roleLabel={getAvatarRoleLabel(currentUserComposerProfile.kind)}
                    timezone={currentUserComposerProfile.prefs?.timezone ?? null}
                    locationLabel={getAvatarLocationLabel(
                      currentUserComposerProfile.location,
                    )}
                    about={currentUserComposerProfile.profile.bio ?? null}
                    sizeClassName="h-8 w-8 rounded-full"
                    statusClassName="bottom-0 right-0 h-2.5 w-2.5"
                    fallbackClassName="text-xs"
                    onProfileClick={
                      currentUserId ? () => onProfileClick(currentUserId) : undefined
                    }
                  />
                ) : null}
                <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-muted/45 px-3 py-1.5">
                  <Input
                    ref={setComposerInputRef(message.ids.id)}
                    value={draftByParent[message.ids.id] ?? ''}
                    onChange={(event) =>
                      handleThreadDraftChange(message.ids.id, event.target.value)
                    }
                    placeholder="Reply in thread..."
                    className="h-9 w-full rounded-full bg-background"
                    disabled={sendingReplyByParent[message.ids.id]}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    className="rounded-full"
                    disabled={
                      !(draftByParent[message.ids.id] ?? '').trim().length ||
                      Boolean(sendingReplyByParent[message.ids.id])
                    }
                  >
                    {sendingReplyByParent[message.ids.id] ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <MessageCircleReply className="mr-1.5 h-3.5 w-3.5" />
                        Reply
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </form>
          ) : null}
        </div>
      ) : null;

      const showUnreadDivider =
        unreadAnchorMessageId !== null &&
        dismissedUnreadAnchorId !== unreadAnchorMessageId &&
        message.ids.id === unreadAnchorMessageId;

      return (
        <div
          key={message.ids.id}
          ref={(el) => {
            if (el) messageRefs.current.set(message.ids.id, el);
            else messageRefs.current.delete(message.ids.id);
          }}
          className="relative transition-all duration-300"
        >
          {showUnreadDivider && (
            <UnreadDivider isDismissing={isUnreadDividerDismissing} />
          )}
          <MessageItem
            message={message}
            onOpenThread={handleThreadIndicatorClick}
            onReplyInThread={isReplyClosed ? undefined : handleReplyInThread}
            threadExpanded={Boolean(expandedThreadsByParent[message.ids.id])}
            isThreadReply={
              Boolean(message.social.thread) &&
              message.social.thread?.parent.messageId !== message.ids.id
            }
            isReadOnly={isReadOnly}
            onProfileClick={onProfileClick}
            onToggleReaction={onToggleReaction}
            onToggleSaved={onToggleSaved}
            onToggleHidden={onToggleHidden}
            onDelete={onDelete}
            onRetrySend={onRetrySend}
            onEditFailedSend={onEditFailedSend}
            onDiscardFailedSend={onDiscardFailedSend}
            actionState={getMessageActionState?.(message.ids.id)}
            currentUserId={currentUserId}
            currentUserCanDeleteAnyMessages={currentUserCanDeleteAnyMessages}
            canPinMessages={currentUserCanPinMessages}
            pinnedMessageIds={pinnedMessageIds}
            pinningMessageIds={pinningMessageIds}
            onTogglePinned={onTogglePinned}
            messageUiThemeKey={messageUiThemeKey}
            inlineThreadContent={feedInlineThreadContent}
            feedGroupPosition={feedGroupPosition}
            showActionControls={showActionControls}
          />
        </div>
      );
    };

    return (
      <ScrollArea
        ref={scrollAreaRootRef}
        className={cn(
          'flex-1 min-h-0',
          messageUiThemeKey === 'feed' && 'bg-background pt-3.5 pb-[22px]',
        )}
      >
        {isLoadingMore ? (
          <div className="sticky top-0 z-10 flex justify-center py-2">
            <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground animate-pulse">
              Loading messages...
            </span>
          </div>
        ) : null}
        {messages.length === 0 ? (
          <div className="flex min-h-[70vh] w-full items-center justify-center">
            <EmptyMessagesState
              title={emptyStateTitle}
              description={emptyStateDescription}
              icon={emptyStateIcon}
              starterAction={emptyStateStarterAction}
            />
          </div>
        ) : null}
        {groupedMessages.map((group) => (
          <div key={group.date}>
            {messageUiThemeKey !== 'feed' && (
              <div className="relative my-4 flex items-center">
                <div className="flex-1 border-t border-border" />
                <span className="mx-4 bg-background px-2 text-xs font-medium text-muted-foreground">
                  {group.date}
                </span>
                <div className="flex-1 border-t border-border" />
              </div>
            )}
            {messageUiThemeKey === 'feed'
              ? buildVisualMessageGroups(
                  // Thread replies are rendered inline under their parent post,
                  // never as standalone feed cards of their own.
                  group.messages.filter(
                    (message) =>
                      !message.social.thread ||
                      message.social.thread.parent.messageId === message.ids.id,
                  ),
                ).map((visualGroup) => {
                  const headerMessage = visualGroup[visualGroup.length - 1]!;
                  const senderName = getProfileDisplayName(
                    headerMessage.core.sender.profile,
                  );
                  const FeedRoleIcon = getFeedRoleIcon(headerMessage.core.sender.kind);
                  return (
                    <div
                      key={visualGroup.map((message) => message.ids.id).join(':')}
                      data-testid="feed-message-post"
                      className="mb-3.5 px-4"
                    >
                      <div className="w-full max-w-[56rem] rounded-[12px] border border-border bg-card px-3 py-3.5">
                        <div
                          className="flex items-start gap-3"
                          data-testid="feed-post-header"
                        >
                          <AvatarWithStatus
                            accountId={headerMessage.core.sender.ids.accountId}
                            profileId={headerMessage.core.sender.ids.id}
                            name={senderName}
                            avatar={headerMessage.core.sender.profile.avatar}
                            presence={headerMessage.core.sender.presence}
                            themeKey={headerMessage.core.sender.ui?.themeKey}
                            roleLabel={getAvatarRoleLabel(headerMessage.core.sender.kind)}
                            timezone={headerMessage.core.sender.prefs?.timezone ?? null}
                            locationLabel={getAvatarLocationLabel(
                              headerMessage.core.sender.location,
                            )}
                            about={headerMessage.core.sender.profile.bio ?? null}
                            sizeClassName="h-9 w-9 rounded-full"
                            statusClassName="bottom-0 right-0 h-2.5 w-2.5"
                            fallbackClassName="text-xs"
                            onProfileClick={() =>
                              onProfileClick(headerMessage.core.sender.ids.id)
                            }
                          />
                          <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2.5 gap-y-1">
                            <div className="min-w-0 flex-1">
                              <button
                                onClick={() =>
                                  onProfileClick(headerMessage.core.sender.ids.id)
                                }
                                className="block max-w-full truncate text-left text-sm font-bold leading-[17px] text-foreground hover:underline"
                              >
                                {currentUserId === headerMessage.core.sender.ids.id
                                  ? 'You'
                                  : senderName}
                              </button>
                              <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[13px] leading-4 text-muted-foreground">
                                <FeedRoleIcon
                                  className="h-[13px] w-[13px] shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="truncate">
                                  {getFeedRoleLabel(headerMessage.core.sender.kind)}
                                </span>
                              </div>
                            </div>
                            <div className="ml-auto flex max-w-full shrink-0 flex-col items-end gap-1">
                              <div className="flex items-start gap-1.5">
                                <span className="cursor-default text-right text-[13px] leading-4 text-muted-foreground">
                                  {formatFeedDate(headerMessage.core.createdAt)}
                                </span>
                                <MessageManagementMenu
                                  message={headerMessage}
                                  currentUserId={currentUserId}
                                  canDeleteAnyMessages={currentUserCanDeleteAnyMessages}
                                  isReadOnly={isReadOnly}
                                  actionState={getMessageActionState?.(
                                    headerMessage.ids.id,
                                  )}
                                  onToggleSaved={() =>
                                    onToggleSaved?.(headerMessage.ids.id)
                                  }
                                  onToggleHidden={() =>
                                    onToggleHidden?.(headerMessage.ids.id)
                                  }
                                  canPinMessages={currentUserCanPinMessages}
                                  isPinned={
                                    pinnedMessageIds?.has(headerMessage.ids.id) ?? false
                                  }
                                  isPinning={
                                    pinningMessageIds?.has(headerMessage.ids.id) ?? false
                                  }
                                  onTogglePinned={() =>
                                    onTogglePinned?.(headerMessage.ids.id)
                                  }
                                  onDelete={() => onDelete?.(headerMessage.ids.id)}
                                  feed
                                />
                              </div>
                              <VisibilityBadge message={headerMessage} />
                            </div>
                          </div>
                        </div>
                        <div className="mt-4 space-y-[3px]" data-testid="feed-post-body">
                          {visualGroup.map((message, visualIndex) =>
                            renderFeedMessageNode(
                              message,
                              visualGroup.length === 1
                                ? 'single'
                                : visualIndex === 0
                                  ? 'first'
                                  : visualIndex === visualGroup.length - 1
                                    ? 'last'
                                    : 'middle',
                              // Every grouped feed message keeps its own action
                              // controls, not just the last in the visual group.
                              true,
                            ),
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              : group.messages.map((message, messageIndex) => {
                  const previousMessage = group.messages[messageIndex - 1] ?? null;
                  const nextMessage = group.messages[messageIndex + 1] ?? null;
                  const isGroupedWithPrevious =
                    previousMessage !== null &&
                    areMessagesInSameVisualGroup(previousMessage, message);
                  const isGroupedWithNext =
                    nextMessage !== null &&
                    areMessagesInSameVisualGroup(message, nextMessage);
                  const feedGroupPosition =
                    isGroupedWithPrevious || isGroupedWithNext
                      ? isGroupedWithPrevious
                        ? isGroupedWithNext
                          ? 'middle'
                          : 'last'
                        : 'first'
                      : undefined;
                  const showUnreadDivider =
                    unreadAnchorMessageId !== null &&
                    dismissedUnreadAnchorId !== unreadAnchorMessageId &&
                    message.ids.id === unreadAnchorMessageId;
                  const isParentRightAligned =
                    currentUserId === message.core.sender.ids.id;
                  const inlineThread =
                    openedThreadByParent[message.ids.id] ?? message.social.thread;
                  const isInlineThreadExpanded =
                    Boolean(inlineThread) &&
                    Boolean(expandedThreadsByParent[message.ids.id]);
                  const inlineReplies = threadRepliesByParent.get(message.ids.id) ?? [];
                  const inlineUnreadCount = Math.max(
                    0,
                    inlineThread?.readState?.unreadCount ?? 0,
                  );
                  const inlineUnreadStartIndex = findInlineUnreadStartIndex({
                    replies: inlineReplies,
                    lastReadMessageId: inlineThread?.readState?.lastReadMessageId,
                    unreadCount: inlineThread?.readState?.unreadCount,
                    currentUserId,
                  });
                  const shouldRenderFeedInlineThread =
                    (messageUiThemeKey as MessageUiThemeKeyVM) === 'feed' &&
                    isInlineThreadExpanded;
                  const feedInlineThreadContent = shouldRenderFeedInlineThread ? (
                    <div
                      className={cn(
                        'pb-1',
                        'animate-in fade-in-0 slide-in-from-top-1 duration-200',
                      )}
                    >
                      {loadingThreadsByParent[message.ids.id] && (
                        <div className="inline-flex items-center gap-2 rounded-full bg-muted/50 px-3 py-1 text-xs text-muted-foreground">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-muted-foreground/70" />
                          Loading replies...
                        </div>
                      )}
                      {(() => {
                        const inlinePreview = getInlineThreadPreview(
                          message.ids.id,
                          inlineReplies,
                          inlineUnreadStartIndex,
                        );
                        return (
                          <>
                            {renderViewEarlierReplies(
                              message.ids.id,
                              inlinePreview.hiddenCount,
                              FEED_INLINE_THREAD_GEOMETRY,
                            )}
                            {inlinePreview.visible.map(
                              (reply, visibleIndex, visibleInlineReplies) => {
                                const replyIndex =
                                  visibleIndex + inlinePreview.hiddenCount;
                                return wrapInlineThreadRow(
                                  reply.ids.id,
                                  renderInlineReply({
                                    reply,
                                    replyIndex,
                                    unreadStartIndex: inlineUnreadStartIndex,
                                    parentMessage: message,
                                    thread: inlineThread,
                                    variant: 'feed',
                                  }),
                                  {
                                    visibleIndex,
                                    visibleCount: visibleInlineReplies.length,
                                    geometry: FEED_INLINE_THREAD_GEOMETRY,
                                    avatarSize: 32,
                                    unreadDivider:
                                      !enableThreadReplyFocus &&
                                      inlineUnreadStartIndex === replyIndex ? (
                                        <UnreadDivider
                                          count={
                                            inlineUnreadCount > 0
                                              ? inlineUnreadCount
                                              : undefined
                                          }
                                          className="my-2"
                                        />
                                      ) : null,
                                  },
                                );
                              },
                            )}
                          </>
                        );
                      })()}
                      {!isReplyClosed && composerOpenByParent[message.ids.id] && (
                        <form
                          className="pt-1"
                          style={{
                            paddingLeft: FEED_INLINE_THREAD_GEOMETRY.gutter,
                            paddingTop: 12,
                          }}
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (!inlineThread) return;
                            void handleSendInlineReply(message, inlineThread);
                          }}
                        >
                          <div className="flex w-full items-start gap-2.5 pt-1">
                            {currentUserComposerProfile ? (
                              <AvatarWithStatus
                                accountId={currentUserComposerProfile.ids.accountId}
                                profileId={currentUserComposerProfile.ids.id}
                                name={currentUserComposerName}
                                avatar={currentUserComposerProfile.profile.avatar}
                                presence={currentUserComposerProfile.presence}
                                themeKey={currentUserComposerProfile.ui?.themeKey}
                                roleLabel={getAvatarRoleLabel(
                                  currentUserComposerProfile.kind,
                                )}
                                timezone={
                                  currentUserComposerProfile.prefs?.timezone ?? null
                                }
                                locationLabel={getAvatarLocationLabel(
                                  currentUserComposerProfile.location,
                                )}
                                about={currentUserComposerProfile.profile.bio ?? null}
                                sizeClassName="h-8 w-8 rounded-full"
                                statusClassName="bottom-0 right-0 h-2.5 w-2.5"
                                fallbackClassName="text-xs"
                                onProfileClick={
                                  currentUserId
                                    ? () => onProfileClick(currentUserId)
                                    : undefined
                                }
                              />
                            ) : null}
                            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-muted/45 px-3 py-1.5">
                              <Input
                                ref={setComposerInputRef(message.ids.id)}
                                value={draftByParent[message.ids.id] ?? ''}
                                onChange={(event) =>
                                  handleThreadDraftChange(
                                    message.ids.id,
                                    event.target.value,
                                  )
                                }
                                placeholder="Reply in thread..."
                                className="h-9 w-full rounded-full bg-background"
                                disabled={sendingReplyByParent[message.ids.id]}
                              />
                              <Button
                                type="submit"
                                size="sm"
                                className="rounded-full"
                                disabled={
                                  !(draftByParent[message.ids.id] ?? '').trim().length ||
                                  Boolean(sendingReplyByParent[message.ids.id])
                                }
                              >
                                {sendingReplyByParent[message.ids.id] ? (
                                  <>
                                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    Saving...
                                  </>
                                ) : (
                                  <>
                                    <MessageCircleReply className="mr-1.5 h-3.5 w-3.5" />
                                    Reply
                                  </>
                                )}
                              </Button>
                            </div>
                          </div>
                        </form>
                      )}
                    </div>
                  ) : null;
                  return (
                    <div
                      key={message.ids.id}
                      ref={(el) => {
                        if (el) messageRefs.current.set(message.ids.id, el);
                        else messageRefs.current.delete(message.ids.id);
                      }}
                      className="relative transition-all duration-300"
                    >
                      {showUnreadDivider && (
                        <UnreadDivider isDismissing={isUnreadDividerDismissing} />
                      )}
                      <MessageItem
                        message={message}
                        onOpenThread={handleThreadIndicatorClick}
                        onReplyInThread={isReplyClosed ? undefined : handleReplyInThread}
                        threadExpanded={Boolean(expandedThreadsByParent[message.ids.id])}
                        isThreadReply={
                          Boolean(message.social.thread) &&
                          message.social.thread?.parent.messageId !== message.ids.id
                        }
                        isReadOnly={isReadOnly}
                        onProfileClick={onProfileClick}
                        onToggleReaction={onToggleReaction}
                        onToggleSaved={onToggleSaved}
                        onToggleHidden={onToggleHidden}
                        onDelete={onDelete}
                        onRetrySend={onRetrySend}
                        onEditFailedSend={onEditFailedSend}
                        onDiscardFailedSend={onDiscardFailedSend}
                        actionState={getMessageActionState?.(message.ids.id)}
                        currentUserId={currentUserId}
                        currentUserCanDeleteAnyMessages={currentUserCanDeleteAnyMessages}
                        canPinMessages={currentUserCanPinMessages}
                        pinnedMessageIds={pinnedMessageIds}
                        pinningMessageIds={pinningMessageIds}
                        onTogglePinned={onTogglePinned}
                        messageUiThemeKey={messageUiThemeKey}
                        inlineThreadContent={feedInlineThreadContent}
                        feedGroupPosition={feedGroupPosition}
                        showActionControls
                      />
                      {isInlineThreadExpanded && (
                        <div className="animate-in fade-in-0 slide-in-from-top-1 duration-200 pb-2 pl-10 pr-2">
                          <div
                            className={cn(
                              'ml-4 max-w-[680px]',
                              'pb-1',
                              isParentRightAligned ? 'md:ml-auto' : '',
                            )}
                          >
                            {loadingThreadsByParent[message.ids.id] && (
                              <div className="inline-flex items-center gap-2 rounded-full bg-muted/50 px-3 py-1 text-xs text-muted-foreground">
                                <span className="h-2 w-2 animate-pulse rounded-full bg-muted-foreground/70" />
                                Loading replies...
                              </div>
                            )}
                            {(() => {
                              const inlinePreview = getInlineThreadPreview(
                                message.ids.id,
                                inlineReplies,
                                inlineUnreadStartIndex,
                              );
                              return (
                                <>
                                  {renderViewEarlierReplies(
                                    message.ids.id,
                                    inlinePreview.hiddenCount,
                                    CLASSIC_INLINE_THREAD_GEOMETRY,
                                  )}
                                  {inlinePreview.visible.map(
                                    (reply, visibleIndex, visibleInlineReplies) => {
                                      const replyIndex =
                                        visibleIndex + inlinePreview.hiddenCount;
                                      return wrapInlineThreadRow(
                                        reply.ids.id,
                                        renderInlineReply({
                                          reply,
                                          replyIndex,
                                          unreadStartIndex: inlineUnreadStartIndex,
                                          parentMessage: message,
                                          thread: inlineThread,
                                          variant: 'classic',
                                        }),
                                        {
                                          visibleIndex,
                                          visibleCount: visibleInlineReplies.length,
                                          geometry: CLASSIC_INLINE_THREAD_GEOMETRY,
                                          avatarSize: 28,
                                          unreadDivider:
                                            !enableThreadReplyFocus &&
                                            inlineUnreadStartIndex === replyIndex ? (
                                              <UnreadDivider
                                                count={
                                                  inlineUnreadCount > 0
                                                    ? inlineUnreadCount
                                                    : undefined
                                                }
                                                className="my-2"
                                              />
                                            ) : null,
                                        },
                                      );
                                    },
                                  )}
                                </>
                              );
                            })()}
                            {!isReplyClosed && composerOpenByParent[message.ids.id] && (
                              <form
                                className="pt-1"
                                style={{
                                  paddingLeft: CLASSIC_INLINE_THREAD_GEOMETRY.gutter,
                                  paddingTop: 12,
                                }}
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  if (!inlineThread) return;
                                  void handleSendInlineReply(message, inlineThread);
                                }}
                              >
                                <div className="flex w-full items-start gap-3">
                                  {currentUserComposerProfile ? (
                                    <AvatarWithStatus
                                      accountId={currentUserComposerProfile.ids.accountId}
                                      profileId={currentUserComposerProfile.ids.id}
                                      name={currentUserComposerName}
                                      avatar={currentUserComposerProfile.profile.avatar}
                                      presence={currentUserComposerProfile.presence}
                                      themeKey={currentUserComposerProfile.ui?.themeKey}
                                      roleLabel={getAvatarRoleLabel(
                                        currentUserComposerProfile.kind,
                                      )}
                                      timezone={
                                        currentUserComposerProfile.prefs?.timezone ?? null
                                      }
                                      locationLabel={getAvatarLocationLabel(
                                        currentUserComposerProfile.location,
                                      )}
                                      about={
                                        currentUserComposerProfile.profile.bio ?? null
                                      }
                                      sizeClassName="h-7 w-7 rounded-full"
                                      fallbackClassName="text-xs"
                                      onProfileClick={
                                        currentUserId
                                          ? () => onProfileClick(currentUserId)
                                          : undefined
                                      }
                                    />
                                  ) : null}
                                  <div className="flex min-w-0 flex-1 items-center gap-2">
                                    <Input
                                      ref={setComposerInputRef(message.ids.id)}
                                      value={draftByParent[message.ids.id] ?? ''}
                                      onChange={(event) =>
                                        handleThreadDraftChange(
                                          message.ids.id,
                                          event.target.value,
                                        )
                                      }
                                      placeholder="Reply in thread..."
                                      className={cn('h-9 w-full rounded-full')}
                                      disabled={sendingReplyByParent[message.ids.id]}
                                    />
                                    <Button
                                      type="submit"
                                      size="sm"
                                      className="rounded-full"
                                      disabled={
                                        !(draftByParent[message.ids.id] ?? '').trim()
                                          .length ||
                                        Boolean(sendingReplyByParent[message.ids.id])
                                      }
                                    >
                                      {sendingReplyByParent[message.ids.id] ? (
                                        <>
                                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                          Saving...
                                        </>
                                      ) : (
                                        <>
                                          <MessageCircleReply className="mr-1.5 h-3.5 w-3.5" />
                                          Reply
                                        </>
                                      )}
                                    </Button>
                                  </div>
                                </div>
                              </form>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
          </div>
        ))}
        <div ref={bottomRef} />
      </ScrollArea>
    );
  },
);

MessageList.displayName = 'MessageList';
