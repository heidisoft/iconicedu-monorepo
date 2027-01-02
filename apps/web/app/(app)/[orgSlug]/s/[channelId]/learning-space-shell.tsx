'use client';

import type {
  ChannelVM,
  ConversationAccessVM,
  LearningSpaceVM,
  MessageEditTextInput,
  MessageSendFileInput,
  MessageSendFilesInput,
  MessageSendTextInput,
  MessageVM,
  UserProfileVM,
} from '@iconicedu/shared-types';
import { LearningSpaceInfoPanel, type MessagesHeaderMenuLink } from '@iconicedu/ui-web';
import { MessagesShellClient } from '@iconicedu/web/app/(app)/[orgSlug]/messages/messages-shell-client';
import { MyLessonActionsProvider } from '@iconicedu/web/components/lessons/my-lesson-actions-provider';
import type { MessageSendRejection } from '@iconicedu/web/lib/messages/message-send-rejection';

export function LearningSpaceShell({
  orgSlug,
  channel,
  learningSpace,
  currentUserId,
  currentUserProfile,
  readOnly = false,
  access,
  showCreateMessageTypeButton = true,
  showAiRefine = false,
  showAiSuggestedReplies = false,
  enableMessagePinning = false,
  canManageSessions = false,
  enableMessageSearch = false,
  enableScheduledSend = false,
  headerMenuLinks,
  enableMessageMarkUnread = false,
  enableMessageReplyReference = false,
  enableNotificationConversationControls = false,
  enableThreadReplyFocus = false,
  focusThreadId = null,
  focusReplyId = null,
  enableMessageSendReliability = false,
  enableMessageAudience = false,
  enableStaffMessageReview = false,
  sendTextMessage,
  sendFileMessage,
  sendFilesMessage,
  editTextMessage,
  toggleReaction,
  toggleSavedMessage,
  deleteMessage,
  toggleHiddenMessage,
}: {
  orgSlug: string;
  channel: ChannelVM;
  learningSpace: LearningSpaceVM | null;
  currentUserId?: string;
  currentUserProfile?: UserProfileVM | null;
  readOnly?: boolean;
  access?: ConversationAccessVM | null;
  showCreateMessageTypeButton?: boolean;
  showAiRefine?: boolean;
  showAiSuggestedReplies?: boolean;
  enableMessagePinning?: boolean;
  /** Staff with `classrooms.schedule`. */
  canManageSessions?: boolean;
  enableMessageSearch?: boolean;
  enableScheduledSend?: boolean;
  headerMenuLinks?: MessagesHeaderMenuLink[];
  enableMessageMarkUnread?: boolean;
  enableMessageReplyReference?: boolean;
  enableNotificationConversationControls?: boolean;
  enableThreadReplyFocus?: boolean;
  focusThreadId?: string | null;
  focusReplyId?: string | null;
  enableMessageSendReliability?: boolean;
  enableMessageAudience?: boolean;
  enableStaffMessageReview?: boolean;
  sendTextMessage: (
    input: MessageSendTextInput,
  ) => Promise<MessageVM | MessageSendRejection>;
  sendFileMessage: (
    input: MessageSendFileInput,
  ) => Promise<MessageVM | MessageSendRejection>;
  sendFilesMessage: (
    input: MessageSendFilesInput,
  ) => Promise<MessageVM | MessageSendRejection>;
  editTextMessage: (input: MessageEditTextInput) => Promise<MessageVM>;
  toggleReaction: (input: {
    orgId: string;
    messageId: string;
    emoji: string;
  }) => Promise<void>;
  toggleSavedMessage: (input: {
    orgId: string;
    messageId: string;
    isSaved: boolean;
  }) => Promise<void>;
  deleteMessage: (input: { orgId: string; messageId: string }) => Promise<void>;
  toggleHiddenMessage: (input: {
    orgId: string;
    messageId: string;
    isHidden: boolean;
  }) => Promise<void>;
}) {
  // The one place its family and tutor change lessons, on the Sessions tab (ADR-041).
  return (
    <MyLessonActionsProvider
      orgId={channel.ids.orgId}
      orgSlug={orgSlug}
      classroomChannelId={channel.ids.id}
      canManageSessions={canManageSessions}
      timeZone={currentUserProfile?.prefs?.timezone ?? null}
    >
      <MessagesShellClient
        orgSlug={orgSlug}
        channel={channel}
        currentUserId={currentUserId}
        currentUserProfile={currentUserProfile}
        readOnly={readOnly}
        access={access}
        showCreateMessageTypeButton={showCreateMessageTypeButton}
        showAiRefine={showAiRefine}
        showAiSuggestedReplies={showAiSuggestedReplies}
        enableMessagePinning={enableMessagePinning}
        enableMessageSearch={enableMessageSearch}
        enableScheduledSend={enableScheduledSend}
        headerMenuLinks={headerMenuLinks}
        enableMessageMarkUnread={enableMessageMarkUnread}
        enableMessageReplyReference={enableMessageReplyReference}
        enableNotificationConversationControls={enableNotificationConversationControls}
        enableThreadReplyFocus={enableThreadReplyFocus}
        focusThreadId={focusThreadId}
        focusReplyId={focusReplyId}
        enableMessageSendReliability={enableMessageSendReliability}
        enableMessageAudience={enableMessageAudience}
        enableStaffMessageReview={enableStaffMessageReview}
        panelRegistry={{
          channel_info: (props) => (
            <LearningSpaceInfoPanel {...props} learningSpace={learningSpace} />
          ),
        }}
        sendTextMessage={sendTextMessage}
        sendFileMessage={sendFileMessage}
        sendFilesMessage={sendFilesMessage}
        editTextMessage={editTextMessage}
        toggleReaction={toggleReaction}
        toggleSavedMessage={toggleSavedMessage}
        deleteMessage={deleteMessage}
        toggleHiddenMessage={toggleHiddenMessage}
      />
    </MyLessonActionsProvider>
  );
}
