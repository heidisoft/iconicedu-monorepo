import { openingPermissions } from '@iconicedu/shared-types';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardHeader } from '@iconicedu/ui-web';
import {
  editTextMessageAction,
  sendFileMessageAction,
  sendFilesMessageAction,
  sendTextMessageAction,
  toggleMessageReactionAction,
  toggleSavedMessageAction,
  deleteMessageAction,
  toggleHiddenMessageAction,
  joinChannelAction,
  listMessageAcknowledgementsAction,
  setMessageAcknowledgementAction,
} from '@iconicedu/web/app/actions/messages';
import { MessagesShellClient } from '@iconicedu/web/app/(app)/[orgSlug]/messages/messages-shell-client';
import { buildChannelById } from '@iconicedu/web/lib/channels/builders/channel.builder';
import { getConversationAccess } from '@iconicedu/web/lib/channels/conversation-access';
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
  enableAnnouncementTools,
  enableSupportQueue,
} from '@iconicedu/web/flags';
import { resolveThreadReplyFocusParams } from '@iconicedu/web/lib/messages/thread-reply-focus';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import {
  channelMenuLinks,
  supportMenuLinks,
} from '@iconicedu/web/app/(app)/[orgSlug]/messages/channel-menu-links';

const INITIAL_MESSAGES_PAGE_SIZE = 40;

export const metadata: Metadata = {
  title: 'Messages',
  description:
    'Read channel conversations, post updates, and stay aligned with your team.',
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
    announcementToolsEnabled,
    supportQueueEnabled,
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
    enableAnnouncementTools.run({ identify }),
    enableSupportQueue.run({ identify }),
  ]);

  const threadReplyFocus = resolveThreadReplyFocusParams(
    await searchParams,
    threadReplyFocusEnabled,
  );
  const orgAccess = await orgAccessRequest;
  const access = await accessRequest;
  // Staff who can edit conversations get a link to the admin editor in the ⋯ menu.
  const headerMenuLinks = [
    ...channelMenuLinks(
      orgSlug,
      { id: channel.ids.id, kind: channel.basics.kind },
      orgAccess?.permissions ?? [],
    ),
    // A team that answers support opens the queue too; the API shows its requests (ADR-037).
    ...supportMenuLinks(
      orgSlug,
      { purpose: channel.basics.purpose },
      orgAccess ? openingPermissions(orgAccess) : [],
      supportQueueEnabled,
    ),
  ];
  return (
    <div className="flex h-[calc(100vh-1.0rem)] flex-col">
      <DashboardHeader />
      <MessagesShellClient
        orgSlug={orgSlug}
        channel={channel}
        currentUserId={profileResponse.data?.id ?? ''}
        currentUserProfile={currentUserProfile}
        readOnly={!access}
        access={access}
        showCreateMessageTypeButton={showCreateMessageTypeButton}
        showAiRefine={showAiRefine}
        showAiSuggestedReplies={showAiSuggestedReplies}
        enableMessagePinning={showMessagePinning}
        headerMenuLinks={headerMenuLinks}
        enableMessageSearch={showMessageSearch}
        enableScheduledSend={showScheduledSend}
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
        joinChannel={joinChannelAction}
        enableAnnouncementTools={announcementToolsEnabled}
        // Staff who answer support aren't asking it anything.
        offerConfidential={
          supportQueueEnabled &&
          channel.basics.purpose === 'support' &&
          !(orgAccess && openingPermissions(orgAccess).includes('support.answer'))
        }
        setMessageAcknowledgement={setMessageAcknowledgementAction}
        listMessageAcknowledgements={listMessageAcknowledgementsAction}
      />
    </div>
  );
}
