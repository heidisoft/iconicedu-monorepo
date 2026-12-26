'use client';

import type { ReactNode } from 'react';
import { useState, useCallback, memo } from 'react';
import {
  AvatarWithStatus,
  getAvatarLocationLabel,
  getAvatarRoleLabel,
} from '@iconicedu/ui-web/components/shared/avatar-with-status';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@iconicedu/ui-web/ui/tooltip';
import type {
  MessageUiThemeKeyVM,
  MessageVM,
  ThreadVM,
  UUID,
} from '@iconicedu/shared-types';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  formatTime,
  formatFullDate,
  formatFeedDate,
} from '@iconicedu/ui-web/lib/message-utils';
import { ReactionBar } from '@iconicedu/ui-web/components/messages/shared/reaction-bar';
import { MessageNotice } from '@iconicedu/ui-web/components/messages/shared/message-notice';
import { ThreadIndicator } from '@iconicedu/ui-web/components/messages/shared/thread-indicator';
import { VisibilityBadge } from '@iconicedu/ui-web/components/messages/shared/visibility-badge';
import { HiddenMessagePlaceholder } from '@iconicedu/ui-web/components/messages/shared/hidden-message-placeholder';
import { RoleNameIndicator } from '@iconicedu/ui-web/components/shared/role-name-indicator';
import { shouldHideMessageQuickActions } from '@iconicedu/ui-web/components/messages/message-action-visibility.utils';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import { Button } from '@iconicedu/ui-web/ui/button';
import { EmojiPicker } from '@iconicedu/ui-web/components/messages/emoji-picker';
import { Bookmark, Loader2, MessageCircleReply, Reply, SmilePlus } from 'lucide-react';
import type { MessageActionState } from '@iconicedu/ui-web/components/messages/context/messages-state-provider';
import { getFeedMessageBubbleClassName } from './feed-message-bubble.styles';
import { getFeedRoleIcon, getFeedRoleLabel } from './feed-message-role';
import { MessageManagementMenu } from './message-management-menu';
import { MessageReplyQuote } from './message-reply-quote';
import { useOptionalMessagesState } from './context/messages-state-provider';
import { isOutsideMessageAudience } from '@iconicedu/utils';

export interface MessageBaseProps {
  message: MessageVM;
  onOpenThread: (thread: ThreadVM, parentMessage: MessageVM) => void | Promise<void>;
  /** Replies in the message's existing thread (a reply button beside the replies pill). */
  onReplyInThread?: (thread: ThreadVM, parentMessage: MessageVM) => void;
  /** The message's thread is open inline. */
  threadExpanded?: boolean;
  isThreadReply?: boolean;
  isReadOnly?: boolean;
  children?: ReactNode;
  inlineThreadContent?: ReactNode;
  className?: string;
  onProfileClick: (userId: UUID) => void;
  onToggleReaction?: (emoji: string, source?: 'bar' | 'picker') => void;
  onToggleSaved?: () => void;
  onToggleHidden?: () => void;
  onDelete?: () => void;
  onRetrySend?: () => void;
  onEditFailedSend?: () => void;
  onDiscardFailedSend?: () => void;
  /** Present only when the caller has already determined this message is edit-eligible. */
  onEdit?: () => void;
  currentUserId?: UUID;
  canDeleteAnyMessages?: boolean;
  actionState?: MessageActionState;
  messageUiThemeKey?: MessageUiThemeKeyVM;
  feedGroupPosition?: 'single' | 'first' | 'middle' | 'last';
  showActionControls?: boolean;
  canPinMessages?: boolean;
  isPinned?: boolean;
  isPinning?: boolean;
  onTogglePinned?: () => void;
}

export const MessageBase = memo(function MessageBase({
  message,
  onOpenThread,
  onReplyInThread,
  threadExpanded = false,
  isThreadReply = false,
  isReadOnly = false,
  children,
  inlineThreadContent,
  className,
  onProfileClick,
  onToggleReaction,
  onToggleSaved,
  onToggleHidden,
  onDelete,
  onRetrySend,
  onEditFailedSend,
  onDiscardFailedSend,
  onEdit,
  currentUserId,
  canDeleteAnyMessages = false,
  actionState,
  messageUiThemeKey = 'classic',
  feedGroupPosition,
  showActionControls = true,
  canPinMessages = false,
  isPinned = false,
  isPinning = false,
  onTogglePinned,
}: MessageBaseProps) {
  const [isThreadActionPending, setIsThreadActionPending] = useState(false);
  const [isQuickActionsActive, setIsQuickActionsActive] = useState(false);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);

  const messagesState = useOptionalMessagesState();
  const replyTo = message.social.replyTo;
  const showReplyQuote =
    Boolean(replyTo) && Boolean(messagesState?.enableMessageReplyReference);
  const isReplyTargetReachable = showReplyQuote
    ? (messagesState?.messages ?? []).some((item) => item.ids.id === replyTo?.messageId)
    : false;
  const handleJumpToReplyOriginal = useCallback(() => {
    if (!replyTo) return;
    messagesState?.scrollToMessage?.(replyTo.messageId);
  }, [messagesState, replyTo]);

  const senderName = getProfileDisplayName(message.core.sender.profile);
  const isOwnMessage = currentUserId === message.core.sender.ids.id;
  const senderLabel = isOwnMessage ? 'You' : senderName;
  const senderNameWithRole = (
    <RoleNameIndicator
      name={senderLabel}
      role={message.core.sender.kind}
      textClassName="truncate"
    />
  );
  const feedRoleLabel = getFeedRoleLabel(message.core.sender.kind);
  const FeedRoleIcon = getFeedRoleIcon(message.core.sender.kind);
  // Staff can review private messages they are not part of, read-only.
  const isStaffReview =
    Boolean(messagesState?.enableStaffMessageReview) &&
    isOutsideMessageAudience({
      visibility: message.core.visibility,
      senderProfileId: message.core.sender.ids.id,
      viewerProfileId: currentUserId,
    });
  const isInteractionDisabled = Boolean(isReadOnly) || isStaffReview;
  // Reactions and thread replies can each be off in a channel people still take part in.
  const access = messagesState?.access;
  const isReactionDisabled = isInteractionDisabled || access?.canReact === false;
  const isReplyDisabled = isInteractionDisabled || access?.canReply === false;
  const shouldHideQuickActions = shouldHideMessageQuickActions(message);
  const pendingReactionEmojis = actionState?.pendingReactionEmojis ?? [];
  const isSaving = Boolean(actionState?.isSaving);
  const isAddingReaction = Boolean(actionState?.isAddingReaction);
  const isFeedTheme = messageUiThemeKey === 'feed';
  const isGroupedFeedChild = isFeedTheme && Boolean(feedGroupPosition);
  const isGroupedClassicChild =
    !isFeedTheme && (feedGroupPosition === 'middle' || feedGroupPosition === 'last');
  // A feed message that shares a post card with siblings (first/middle/last, not
  // a standalone "single") has no header of its own, so it carries its own
  // compact save + management actions — the same rule classic grouping uses.
  const isFeedGroupMember =
    isFeedTheme &&
    (feedGroupPosition === 'first' ||
      feedGroupPosition === 'middle' ||
      feedGroupPosition === 'last');
  const hasReactions = message.social.reactions.length > 0;
  const hasThread = !isThreadReply && Boolean(message.social.thread);
  const sendFailed = Boolean(actionState?.sendFailed);
  const shouldShowQuickActionControls = showActionControls && !shouldHideQuickActions;
  const shouldShowActionsRow = hasReactions || hasThread;
  const shouldPinQuickActions = isQuickActionsActive || isEmojiPickerOpen;
  const shouldShowCompactManagementActions = isFeedGroupMember || isGroupedClassicChild;
  const shouldFrameFeedContent =
    isFeedTheme &&
    ![
      'image',
      'file',
      'audio-recording',
      'link-preview',
      'lesson-assignment',
      'session-summary',
      'progress-update',
      'event-reminder',
      'homework-submission',
      'feedback-request',
      'session-booking',
      'payment-reminder',
      'live-session-started',
      'session-complete',
      'design-file-update',
    ].includes(message.core.type);

  const handleProfileClick = useCallback(() => {
    onProfileClick(message.core.sender.ids.id);
  }, [onProfileClick, message.core.sender.ids.id]);

  const handleToggleReaction = useCallback(
    (emoji: string, source: 'bar' | 'picker' = 'bar') => {
      if (isReactionDisabled) return;
      onToggleReaction?.(emoji, source);
    },
    [isReactionDisabled, onToggleReaction],
  );

  const handleThreadClick = useCallback(() => {
    const openThread = async () => {
      setIsThreadActionPending(true);
      try {
        if (message.social.thread) {
          await Promise.resolve(onOpenThread(message.social.thread, message));
          return;
        }
        if (isReplyDisabled) return;

        const snippet =
          'content' in message && message.content?.text ? message.content.text : null;
        const newThread: ThreadVM = {
          ids: { id: message.ids.id, orgId: message.ids.orgId },
          parent: {
            messageId: message.ids.id,
            snippet,
            authorId: message.core.sender.ids.id,
            authorName: senderName,
          },
          stats: {
            messageCount: 1,
            lastReplyAt: new Date().toISOString(),
          },
          participants: [message.core.sender],
        };

        await Promise.resolve(onOpenThread(newThread, message));
      } finally {
        setIsThreadActionPending(false);
      }
    };

    void openThread();
  }, [isReplyDisabled, message, onOpenThread, senderName]);

  const managementProps = {
    message,
    currentUserId,
    canDeleteAnyMessages: canDeleteAnyMessages && !isStaffReview,
    isReadOnly: isInteractionDisabled,
    actionState,
    onToggleSaved,
    onToggleHidden,
    onDelete,
    onEdit,
    feed: isFeedTheme,
    canPinMessages: canPinMessages && !isStaffReview,
    isPinned,
    isPinning,
    onTogglePinned,
  };
  const actionsMenu = <MessageManagementMenu {...managementProps} />;
  const quickActionControls = shouldShowQuickActionControls ? (
    <>
      {isReactionDisabled ? (
        <Button
          variant="ghost"
          size="icon"
          disabled
          className={cn(
            'rounded-full border border-border bg-background text-muted-foreground shadow-sm',
            isFeedTheme ? 'h-6 w-6' : 'h-7 w-7',
          )}
          aria-label="Add emoji"
        >
          <SmilePlus className={isFeedTheme ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        </Button>
      ) : (
        <EmojiPicker
          onEmojiSelect={(emoji) => handleToggleReaction(emoji, 'picker')}
          onOpenChange={setIsEmojiPickerOpen}
        >
          <Button
            variant="ghost"
            size="icon"
            disabled={isAddingReaction}
            className={cn(
              'rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground',
              isFeedTheme ? 'h-6 w-6' : 'h-7 w-7',
            )}
            aria-label="Add emoji"
          >
            {isAddingReaction ? (
              <Loader2
                className={cn('animate-spin', isFeedTheme ? 'h-3.5 w-3.5' : 'h-4 w-4')}
              />
            ) : (
              <SmilePlus className={isFeedTheme ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
            )}
          </Button>
        </EmojiPicker>
      )}

      {!isThreadReply ? (
        message.social.thread ? null : (
          <Button
            variant="ghost"
            size={isFeedTheme ? 'sm' : 'icon'}
            onClick={handleThreadClick}
            disabled={isReplyDisabled || isThreadActionPending}
            className={cn(
              'rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground',
              isFeedTheme ? 'h-6 gap-1 px-2 text-xs' : 'h-7 w-7',
            )}
            aria-label="Reply"
          >
            {isThreadActionPending ? (
              <Loader2
                className={cn('animate-spin', isFeedTheme ? 'h-3.5 w-3.5' : 'h-4 w-4')}
              />
            ) : (
              <MessageCircleReply className={isFeedTheme ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
            )}
            {isFeedTheme ? <span>Reply</span> : null}
          </Button>
        )
      ) : null}
      {shouldShowCompactManagementActions ? (
        <>
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              'rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground',
              isFeedTheme ? 'h-6 w-6' : 'h-7 w-7',
            )}
            onClick={onToggleSaved}
            disabled={isInteractionDisabled || isSaving}
            aria-label={message.state?.isSaved ? 'Unsave message' : 'Save message'}
          >
            {isSaving ? (
              <Loader2
                className={cn('animate-spin', isFeedTheme ? 'h-3.5 w-3.5' : 'h-4 w-4')}
              />
            ) : (
              <Bookmark
                className={cn(
                  isFeedTheme ? 'h-3.5 w-3.5' : 'h-4 w-4',
                  message.state?.isSaved && 'fill-primary text-primary',
                )}
              />
            )}
          </Button>
          {actionsMenu}
        </>
      ) : null}
    </>
  ) : null;

  if (message.state?.isHidden) {
    return (
      <div
        className={cn(
          'group relative flex w-full items-start gap-3 px-2 py-1.5',
          isOwnMessage ? 'justify-end' : 'justify-start',
        )}
      >
        <div
          className={cn(
            'flex w-full max-w-[min(78ch,85%)] items-start gap-3',
            isOwnMessage ? 'flex-row-reverse' : 'flex-row',
          )}
        >
          <div className="flex-shrink-0">
            <AvatarWithStatus
              accountId={message.core.sender.ids.accountId}
              profileId={message.core.sender.ids.id}
              name={senderName}
              avatar={message.core.sender.profile.avatar}
              presence={message.core.sender.presence}
              themeKey={message.core.sender.ui?.themeKey}
              roleLabel={getAvatarRoleLabel(message.core.sender.kind)}
              timezone={message.core.sender.prefs?.timezone ?? null}
              locationLabel={getAvatarLocationLabel(message.core.sender.location)}
              about={message.core.sender.profile.bio ?? null}
              sizeClassName="h-9 w-9 rounded-full"
              onProfileClick={handleProfileClick}
            />
          </div>
          <div className="flex-1 min-w-0">
            <div
              className={cn(
                'mb-1 flex items-center gap-2',
                isOwnMessage ? 'justify-end' : 'justify-start',
              )}
            >
              {isOwnMessage ? (
                <>
                  <span className="text-xs text-muted-foreground cursor-default">
                    {formatTime(message.core.createdAt)}
                  </span>
                  <button
                    onClick={handleProfileClick}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    {senderNameWithRole}
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={handleProfileClick}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    {senderNameWithRole}
                  </button>
                  <span className="text-xs text-muted-foreground cursor-default">
                    {formatTime(message.core.createdAt)}
                  </span>
                </>
              )}
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="sr-only">{formatTime(message.core.createdAt)}</span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{formatFullDate(message.core.createdAt)}</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <HiddenMessagePlaceholder
              onUnhide={onToggleHidden}
              canUnhide={isOwnMessage}
            />
          </div>
        </div>
      </div>
    );
  }

  const renderedMessage = (
    <div
      onMouseEnter={() => setIsQuickActionsActive(true)}
      onMouseLeave={() => setIsQuickActionsActive(false)}
      onFocusCapture={() => setIsQuickActionsActive(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setIsQuickActionsActive(false);
        }
      }}
      className={cn(
        'group relative flex w-full items-start gap-3 transition-colors',
        isGroupedFeedChild
          ? 'px-0 py-0 justify-start'
          : isGroupedClassicChild
            ? 'px-2 py-0.5'
            : isFeedTheme
              ? 'px-4 py-2 justify-start'
              : 'px-2 py-2',
        !isFeedTheme && (isOwnMessage ? 'justify-end' : 'justify-start'),
        className,
      )}
      role={isFeedTheme ? 'group' : undefined}
      aria-label={isFeedTheme ? `Message from ${senderLabel}` : undefined}
      tabIndex={isFeedTheme ? 0 : undefined}
      data-message-id={message.ids.id}
      data-message-ui-theme={messageUiThemeKey}
    >
      <div
        className={cn(
          'relative flex w-full items-start',
          isGroupedFeedChild
            ? 'w-full gap-0'
            : isFeedTheme
              ? cn(
                  'max-w-[min(56rem,100%)] gap-3 rounded-xl border border-border bg-card px-3 py-3.5',
                  feedGroupPosition === 'first' && 'rounded-b-none',
                )
              : 'max-w-[min(78ch,85%)] gap-3',
          !isFeedTheme && (isOwnMessage ? 'flex-row-reverse' : 'flex-row'),
        )}
      >
        {!isGroupedFeedChild && (
          <div className="flex-shrink-0">
            {isGroupedClassicChild ? (
              <div className="h-9 w-9" aria-hidden="true" />
            ) : (
              <AvatarWithStatus
                accountId={message.core.sender.ids.accountId}
                profileId={message.core.sender.ids.id}
                name={senderName}
                avatar={message.core.sender.profile.avatar}
                presence={message.core.sender.presence}
                themeKey={message.core.sender.ui?.themeKey}
                roleLabel={getAvatarRoleLabel(message.core.sender.kind)}
                timezone={message.core.sender.prefs?.timezone ?? null}
                locationLabel={getAvatarLocationLabel(message.core.sender.location)}
                about={message.core.sender.profile.bio ?? null}
                sizeClassName="h-9 w-9 rounded-full"
                statusClassName={isFeedTheme ? 'bottom-0 right-0 h-2.5 w-2.5' : undefined}
                fallbackClassName={isFeedTheme ? 'text-xs' : undefined}
                onProfileClick={handleProfileClick}
              />
            )}
          </div>
        )}

        <div className={cn('min-w-0', isFeedTheme ? 'w-full' : 'w-fit max-w-[78ch]')}>
          {!isGroupedFeedChild && !isGroupedClassicChild && (
            <div
              className={cn(
                'mb-2 flex items-center gap-2',
                isFeedTheme
                  ? 'justify-start'
                  : isOwnMessage
                    ? 'justify-end'
                    : 'justify-start',
              )}
            >
              {isFeedTheme ? (
                <div className="flex w-full items-start gap-2.5">
                  <div className="min-w-0 flex-1">
                    <button
                      onClick={handleProfileClick}
                      className="block max-w-full truncate text-left text-sm font-semibold leading-tight text-foreground hover:underline"
                    >
                      {senderNameWithRole}
                    </button>
                    <div className="mt-1 flex min-w-0 items-center gap-1 text-xs leading-none text-muted-foreground">
                      <FeedRoleIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{feedRoleLabel}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <div className="flex items-center gap-1">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-default whitespace-nowrap text-xs text-muted-foreground/90">
                              {formatFeedDate(message.core.createdAt)}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>{formatFullDate(message.core.createdAt)}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                      {actionsMenu}
                    </div>
                    <VisibilityBadge message={message} />
                  </div>
                </div>
              ) : isOwnMessage ? (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={onToggleSaved}
                    disabled={isInteractionDisabled || isSaving}
                    aria-label={
                      message.state?.isSaved ? 'Unsave message' : 'Save message'
                    }
                  >
                    {isSaving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Bookmark
                        className={cn(
                          'h-4 w-4',
                          message.state?.isSaved && 'fill-primary text-primary',
                        )}
                      />
                    )}
                  </Button>
                  {actionsMenu}
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="cursor-default text-xs text-muted-foreground/90">
                          {formatTime(message.core.createdAt)}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>{formatFullDate(message.core.createdAt)}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <button
                    onClick={handleProfileClick}
                    className="text-sm font-semibold text-muted-foreground/80 hover:underline"
                  >
                    {senderNameWithRole}
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={handleProfileClick}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    {senderNameWithRole}
                  </button>
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="cursor-default text-xs text-muted-foreground/90">
                          {formatTime(message.core.createdAt)}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>{formatFullDate(message.core.createdAt)}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={onToggleSaved}
                    disabled={isInteractionDisabled || isSaving}
                    aria-label={
                      message.state?.isSaved ? 'Unsave message' : 'Save message'
                    }
                  >
                    {isSaving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Bookmark
                        className={cn(
                          'h-4 w-4',
                          message.state?.isSaved && 'fill-primary text-primary',
                        )}
                      />
                    )}
                  </Button>
                  {actionsMenu}
                </>
              )}
              {!isFeedTheme && <VisibilityBadge message={message} />}
              {message.state?.isEdited && (
                <span className={cn('text-[10px]', 'text-muted-foreground')}>
                  (edited)
                </span>
              )}
            </div>
          )}

          <div
            className={cn(
              'group/message-bubble relative max-w-full overflow-visible',
              isFeedTheme ? 'block' : 'inline-block',
            )}
          >
            <div
              className={cn(
                'max-w-full text-foreground',
                shouldFrameFeedContent
                  ? cn('block w-full', getFeedMessageBubbleClassName(isOwnMessage))
                  : isFeedTheme
                    ? 'block w-full text-sm leading-relaxed'
                    : 'w-fit rounded-[12px] px-3 py-2',
                // flag-exempt: readability maintenance for existing chat bubbles; matches mobile surfaces.
                !isFeedTheme &&
                  (isOwnMessage ? 'bg-chat-bubble-own' : 'bg-chat-bubble-other'),
              )}
            >
              {showReplyQuote && replyTo ? (
                <MessageReplyQuote
                  replyTo={replyTo}
                  isReachable={isReplyTargetReachable}
                  onClick={isReplyTargetReachable ? handleJumpToReplyOriginal : undefined}
                />
              ) : null}
              {children}
            </div>
            {quickActionControls && !isFeedTheme ? (
              <div
                className={cn(
                  'pointer-events-none absolute z-20 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
                  isFeedTheme
                    ? 'right-2 top-2'
                    : isOwnMessage
                      ? 'right-full top-1/2 mr-2 -translate-y-1/2'
                      : 'left-full top-1/2 ml-2 -translate-y-1/2',
                  shouldPinQuickActions && 'pointer-events-auto opacity-100',
                )}
              >
                {quickActionControls}
              </div>
            ) : null}
          </div>

          {message.notice ? <MessageNotice message={message} /> : null}

          {shouldShowActionsRow || (isFeedTheme && quickActionControls) ? (
            <div
              className={cn(
                'mt-2 flex flex-wrap items-center',
                isFeedTheme
                  ? 'min-h-[34px] justify-start gap-1.5 text-xs'
                  : isOwnMessage
                    ? 'justify-end gap-2'
                    : 'justify-start gap-2',
              )}
            >
              {isFeedTheme && quickActionControls}
              <div className={cn(isReactionDisabled && 'pointer-events-none opacity-60')}>
                <ReactionBar
                  reactions={message.social.reactions}
                  onToggleReaction={isReactionDisabled ? undefined : handleToggleReaction}
                  pendingEmojis={pendingReactionEmojis}
                  size={isFeedTheme ? 'compact' : 'default'}
                />
              </div>

              {hasThread && message.social.thread ? (
                <>
                  <ThreadIndicator
                    thread={message.social.thread}
                    onClick={handleThreadClick}
                    unreadCount={message.social.thread.readState?.unreadCount}
                    expanded={threadExpanded}
                  />
                  {onReplyInThread ? (
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() =>
                        message.social.thread &&
                        onReplyInThread(message.social.thread, message)
                      }
                      disabled={isReplyDisabled}
                      className="h-7 w-7 self-center rounded-full"
                      aria-label="Reply in thread"
                    >
                      <Reply className="h-4 w-4" />
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}

          {inlineThreadContent ? (
            <div className={isFeedTheme ? 'mt-2' : 'mt-3'}>{inlineThreadContent}</div>
          ) : null}

          {sendFailed ? (
            <div
              className={cn(
                'mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs',
                isFeedTheme
                  ? 'justify-start'
                  : isOwnMessage
                    ? 'justify-end'
                    : 'justify-start',
              )}
            >
              <span className="font-medium text-destructive">Not sent</span>
              {onRetrySend ? (
                <button
                  type="button"
                  onClick={onRetrySend}
                  className="font-medium text-primary hover:underline"
                >
                  Retry
                </button>
              ) : null}
              {onEditFailedSend ? (
                <button
                  type="button"
                  onClick={onEditFailedSend}
                  className="font-medium text-muted-foreground hover:underline"
                >
                  Edit
                </button>
              ) : null}
              {onDiscardFailedSend ? (
                <button
                  type="button"
                  onClick={onDiscardFailedSend}
                  className="font-medium text-muted-foreground hover:underline"
                >
                  Discard
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
  return isFeedTheme ? (
    <MessageManagementMenu {...managementProps}>{renderedMessage}</MessageManagementMenu>
  ) : (
    renderedMessage
  );
});
