import { openingPermissions } from '@iconicedu/shared-types';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardHeader } from '@iconicedu/ui-web';
import { LearningSpaceShell } from '@iconicedu/web/app/(app)/[orgSlug]/s/[channelId]/learning-space-shell';
import {
  editTextMessageAction,
  sendFileMessageAction,
  sendFilesMessageAction,
  sendTextMessageAction,
  toggleMessageReactionAction,
  toggleSavedMessageAction,
  deleteMessageAction,
  toggleHiddenMessageAction,
} from '@iconicedu/web/app/actions/messages';
import { buildChannelById } from '@iconicedu/web/lib/channels/builders/channel.builder';
import { getConversationAccess } from '@iconicedu/web/lib/channels/conversation-access';
import { buildLearningSpaceByChannelId } from '@iconicedu/web/lib/spaces/builders/learning-space.builder';
import { LEARNING_SPACE_MESSAGES_SECTION_TITLE } from '@iconicedu/web/app/(app)/[orgSlug]/s/[channelId]/page.constants';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import {
  enableAiRefine,
  enableAiSuggestedReplies,
  enableMessagePinning,
  enableMessageSearch,
  enableMessageTypeComposer,
  enableScheduledSend,
  enableMessageMarkUnread,
  enableMessageReplyReference,
  enableNotificationConversationControls,
  enableThreadReplyFocus,
  enableMessageSendReliability,
  enableChannelCommunications,
} from '@iconicedu/web/flags';
import { ClassroomBillingLink } from '@iconicedu/web/app/(app)/[orgSlug]/s/[channelId]/classroom-billing-link';
import { resolveThreadReplyFocusParams } from '@iconicedu/web/lib/messages/thread-reply-focus';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { classroomMenuLinks } from '@iconicedu/web/app/(app)/[orgSlug]/s/[channelId]/classroom-menu-links';

const INITIAL_MESSAGES_PAGE_SIZE = 40;

export const metadata: Metadata = {
  title: 'Classroom',
  description:
    'Follow classroom updates, resources, and messages for this learning space.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; channelId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, channelId } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse, currentUserProfile } = await getDashboardProfileContext(
    supabase,
    account.id,
  );
  const channel = await buildChannelById(supabase, account.org_id, channelId, {
    accountId: account.id,
    profileId: profileResponse.data?.id ?? null,
    messagesLimit: INITIAL_MESSAGES_PAGE_SIZE,
  });
  const learningSpace = await buildLearningSpaceByChannelId(
    supabase,
    account.org_id,
    channelId,
  );

  if (!channel) {
    notFound();
  }
  const orgAccessRequest = getOrgAccess(account.org_id);
  const accessRequest = getConversationAccess(supabase, {
    orgId: account.org_id,
    channelId: channel.ids.id,
    profileId: profileResponse.data?.id ?? null,
  });
  const identify = { profileId: profileResponse.data?.id ?? null };
  const [
    showCreateMessageTypeButton,
    showAiRefine,
    showAiSuggestedReplies,
    showMessagePinning,
    showMessageSearch,
    showScheduledSend,
    markUnreadEnabled,
    replyReferenceEnabled,
    notificationConversationControlsEnabled,
    threadReplyFocusEnabled,
    messageSendReliabilityEnabled,
    messageAudienceEnabled,
  ] = await Promise.all([
    enableMessageTypeComposer.run({ identify }),
    enableAiRefine.run({ identify }),
    enableAiSuggestedReplies.run({ identify }),
    enableMessagePinning.run({ identify }),
    enableMessageSearch.run({ identify }),
    enableScheduledSend.run({ identify }),
    enableMessageMarkUnread.run({ identify }),
    enableMessageReplyReference.run({ identify }),
    enableNotificationConversationControls.run({ identify }),
    enableThreadReplyFocus.run({ identify }),
    enableMessageSendReliability.run({ identify }),
    enableChannelCommunications.run({ identify }),
  ]);

  const threadReplyFocus = resolveThreadReplyFocusParams(
    await searchParams,
    threadReplyFocusEnabled,
  );
  const orgAccess = await orgAccessRequest;
  // With the team permissions in use: the API checks this classroom (ADR-037).
  const usable = orgAccess ? openingPermissions(orgAccess) : [];
  const access = await accessRequest;
  const headerMenuLinks = learningSpace
    ? classroomMenuLinks(orgSlug, learningSpace.ids.id, usable)
    : [];
  return (
    <div className="flex h-[calc(100vh-1.0rem)] flex-col">
      <DashboardHeader title={LEARNING_SPACE_MESSAGES_SECTION_TITLE} />
      {learningSpace ? (
        // TASK-022: a billing guardian opens Billing on this classroom.
        <ClassroomBillingLink
          orgId={account.org_id}
          orgSlug={orgSlug}
          classroomId={learningSpace.ids.id}
        />
      ) : null}
      <LearningSpaceShell
        orgSlug={orgSlug}
        channel={channel}
        learningSpace={learningSpace}
        currentUserId={profileResponse.data?.id ?? ''}
        currentUserProfile={currentUserProfile}
        readOnly={!access}
        access={access}
        showCreateMessageTypeButton={showCreateMessageTypeButton}
        showAiRefine={showAiRefine}
        showAiSuggestedReplies={showAiSuggestedReplies}
        enableMessagePinning={showMessagePinning}
        canManageSessions={usable.includes('classrooms.schedule')}
        enableMessageSearch={showMessageSearch}
        enableScheduledSend={showScheduledSend}
        headerMenuLinks={headerMenuLinks}
        enableMessageMarkUnread={markUnreadEnabled}
        enableMessageReplyReference={replyReferenceEnabled}
        enableNotificationConversationControls={notificationConversationControlsEnabled}
        enableThreadReplyFocus={threadReplyFocusEnabled}
        focusThreadId={threadReplyFocus.focusThreadId}
        focusReplyId={threadReplyFocus.focusReplyId}
        enableMessageSendReliability={messageSendReliabilityEnabled}
        enableMessageAudience={messageAudienceEnabled}
        // Staff review of private messages ships with channel audiences; the
        // API applies the same enable-channel-communications flag.
        enableStaffMessageReview={messageAudienceEnabled}
        sendTextMessage={sendTextMessageAction}
        sendFileMessage={sendFileMessageAction}
        sendFilesMessage={sendFilesMessageAction}
        editTextMessage={editTextMessageAction}
        toggleReaction={toggleMessageReactionAction}
        toggleSavedMessage={toggleSavedMessageAction}
        deleteMessage={deleteMessageAction}
        toggleHiddenMessage={toggleHiddenMessageAction}
      />
    </div>
  );
}
