'use client';

import { memo, type ReactNode } from 'react';
import type {
  MessageUiThemeKeyVM,
  MessageVM,
  ThreadVM,
  UUID,
} from '@iconicedu/shared-types';
import {
  isTextMessage,
  isImageMessage,
  isFileMessage,
  isDesignFileUpdateMessage,
  isPaymentReminderMessage,
  isEventReminderMessage,
  isFeedbackRequestMessage,
  isLessonAssignmentMessage,
  isProgressUpdateMessage,
  isSessionBookingMessage,
  isSessionCompleteMessage,
  isSessionSummaryMessage,
  isHomeworkSubmissionMessage,
  isLinkPreviewMessage,
  isAudioRecordingMessage,
  isLiveSessionStartedMessage,
  isMessageVisibleToUser,
} from '@iconicedu/ui-web/lib/message-guards';
import {
  TextMessage,
  ImageMessage,
  FileMessage,
  DesignFileMessage,
  PaymentReminderMessage,
  EventReminderMessage,
  FeedbackRequestMessage,
  LessonAssignmentMessage,
  ProgressUpdateMessage,
  SessionBookingMessage,
  SessionCompleteMessage,
  SessionSummaryMessage,
  HomeworkSubmissionMessage,
  AudioMessage,
  LinkPreviewMessage,
  LiveSessionStartedMessage,
} from '@iconicedu/ui-web/components/messages/message-types';
import {
  type MessageActionState,
  useOptionalMessagesState,
} from '@iconicedu/ui-web/components/messages/context/messages-state-provider';

interface MessageItemProps {
  message: MessageVM;
  onOpenThread: (thread: ThreadVM, parentMessage: MessageVM) => void | Promise<void>;
  onReplyInThread?: (thread: ThreadVM, parentMessage: MessageVM) => void;
  threadExpanded?: boolean;
  isThreadReply?: boolean;
  isReadOnly?: boolean;
  currentUserId?: UUID;
  currentUserCanDeleteAnyMessages?: boolean;
  onProfileClick: (userId: UUID) => void;
  onToggleReaction?: (
    messageId: string,
    emoji: string,
    source?: 'bar' | 'picker',
  ) => void;
  onToggleSaved?: (messageId: string) => void;
  onToggleHidden?: (messageId: string) => void;
  onToggleImportant?: (messageId: string) => void;
  onDelete?: (messageId: string) => void;
  onRetrySend?: (messageId: string) => void;
  onEditFailedSend?: (messageId: string) => void;
  onDiscardFailedSend?: (messageId: string) => void;
  actionState?: MessageActionState;
  messageUiThemeKey?: MessageUiThemeKeyVM;
  inlineThreadContent?: ReactNode;
  feedGroupPosition?: 'single' | 'first' | 'middle' | 'last';
  showActionControls?: boolean;
  canPinMessages?: boolean;
  pinnedMessageIds?: ReadonlySet<string>;
  pinningMessageIds?: ReadonlySet<string>;
  onTogglePinned?: (messageId: string) => void;
}

export const MessageItem = memo(function MessageItem({
  message,
  onOpenThread,
  onReplyInThread,
  threadExpanded,
  isThreadReply = false,
  isReadOnly = false,
  currentUserId = 'user-1',
  currentUserCanDeleteAnyMessages = false,
  onProfileClick,
  onToggleReaction,
  onToggleSaved,
  onToggleHidden,
  onToggleImportant,
  onDelete,
  onRetrySend,
  onEditFailedSend,
  onDiscardFailedSend,
  actionState,
  messageUiThemeKey = 'classic',
  inlineThreadContent,
  feedGroupPosition,
  showActionControls,
  canPinMessages = false,
  pinnedMessageIds,
  pinningMessageIds,
  onTogglePinned,
}: MessageItemProps) {
  const messagesState = useOptionalMessagesState();
  // Defence in depth for rows a viewer should not have received. While staff
  // review is enabled the server deliberately returns private messages to
  // staff outside the audience (read-only), so they must render.
  if (
    !isMessageVisibleToUser(message, currentUserId) &&
    !messagesState?.enableStaffMessageReview
  ) {
    return null;
  }

  const handleToggleReaction = (emoji: string, source?: 'bar' | 'picker') => {
    onToggleReaction?.(message.ids.id, emoji, source);
  };

  const handleToggleSaved = () => {
    onToggleSaved?.(message.ids.id);
  };

  const handleToggleHidden = () => {
    onToggleHidden?.(message.ids.id);
  };

  const handleToggleImportant = () => {
    onToggleImportant?.(message.ids.id);
  };

  const handleDelete = () => {
    onDelete?.(message.ids.id);
  };

  const handleTogglePinned = () => {
    onTogglePinned?.(message.ids.id);
  };

  const handleRetrySend = () => {
    onRetrySend?.(message.ids.id);
  };

  const handleEditFailedSend = () => {
    onEditFailedSend?.(message.ids.id);
  };

  const handleDiscardFailedSend = () => {
    onDiscardFailedSend?.(message.ids.id);
  };

  const commonProps = {
    onOpenThread,
    isThreadReply,
    isReadOnly,
    onProfileClick,
    onToggleReaction: handleToggleReaction,
    onToggleSaved: handleToggleSaved,
    onToggleHidden: handleToggleHidden,
    onToggleImportant: handleToggleImportant,
    onDelete: handleDelete,
    onRetrySend: onRetrySend ? handleRetrySend : undefined,
    onEditFailedSend: onEditFailedSend ? handleEditFailedSend : undefined,
    onDiscardFailedSend: onDiscardFailedSend ? handleDiscardFailedSend : undefined,
    currentUserId,
    canDeleteAnyMessages: currentUserCanDeleteAnyMessages,
    actionState,
    messageUiThemeKey,
    inlineThreadContent,
    onReplyInThread,
    threadExpanded,
    feedGroupPosition,
    showActionControls,
    canPinMessages,
    isPinned: pinnedMessageIds?.has(message.ids.id) ?? false,
    isPinning: pinningMessageIds?.has(message.ids.id) ?? false,
    onTogglePinned: handleTogglePinned,
  };

  if (isTextMessage(message)) {
    return <TextMessage message={message} {...commonProps} />;
  }

  if (isImageMessage(message)) {
    return <ImageMessage message={message} {...commonProps} />;
  }

  if (isFileMessage(message)) {
    return <FileMessage message={message} {...commonProps} />;
  }

  if (isDesignFileUpdateMessage(message)) {
    return <DesignFileMessage message={message} {...commonProps} />;
  }

  if (isPaymentReminderMessage(message)) {
    return <PaymentReminderMessage message={message} {...commonProps} />;
  }

  if (isEventReminderMessage(message)) {
    return <EventReminderMessage message={message} {...commonProps} />;
  }

  if (isFeedbackRequestMessage(message)) {
    return <FeedbackRequestMessage message={message} {...commonProps} />;
  }

  if (isLessonAssignmentMessage(message)) {
    return <LessonAssignmentMessage message={message} {...commonProps} />;
  }

  if (isProgressUpdateMessage(message)) {
    return <ProgressUpdateMessage message={message} {...commonProps} />;
  }

  if (isSessionBookingMessage(message)) {
    return <SessionBookingMessage message={message} {...commonProps} />;
  }

  if (isSessionCompleteMessage(message)) {
    return <SessionCompleteMessage message={message} {...commonProps} />;
  }

  if (isSessionSummaryMessage(message)) {
    return <SessionSummaryMessage message={message} {...commonProps} />;
  }

  if (isHomeworkSubmissionMessage(message)) {
    return <HomeworkSubmissionMessage message={message} {...commonProps} />;
  }

  if (isAudioRecordingMessage(message)) {
    return <AudioMessage message={message} {...commonProps} />;
  }

  if (isLinkPreviewMessage(message)) {
    return <LinkPreviewMessage message={message} {...commonProps} />;
  }

  if (isLiveSessionStartedMessage(message)) {
    return <LiveSessionStartedMessage message={message} {...commonProps} />;
  }

  return null;
});
