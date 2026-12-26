import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { isReviewableConversation } from '@iconicedu/shared-types';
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
} from '@iconicedu/web/app/actions/messages';
import { MessagesShellClient } from '@iconicedu/web/app/(app)/[orgSlug]/messages/messages-shell-client';

import { buildUserProfilesByIds } from '@iconicedu/web/lib/profile/builders/user-profile.builder';
import { ensureDirectMessage } from '@iconicedu/web/lib/channels/ensure-direct-message';
import { CannotMessage } from '@iconicedu/web/app/(app)/[orgSlug]/dm/cannot-message';
import {
  buildChannelByDmKey,
  buildChannelById,
} from '@iconicedu/web/lib/channels/builders/channel.builder';
import { getGroupOrigin } from '@iconicedu/web/lib/channels/group-messages';
import { getConversationAccess } from '@iconicedu/web/lib/channels/conversation-access';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import {
  enableAiRefine,
  enableGroupMessages,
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
} from '@iconicedu/web/flags';
import { resolveThreadReplyFocusParams } from '@iconicedu/web/lib/messages/thread-reply-focus';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { channelMenuLinks } from '@iconicedu/web/app/(app)/[orgSlug]/messages/channel-menu-links';

const INITIAL_MESSAGES_PAGE_SIZE = 40;

export const metadata: Metadata = {
  title: 'Direct Messages',
  description: 'Read and reply to direct messages with your ICONIC Academy contacts.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; channelId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, channelId } = await params;
  const { supabase, account, dashboardPath } = await getDashboardAccountContext(orgSlug);
  const { profileResponse, currentUserProfile } = await getDashboardProfileContext(
    supabase,
    account.id,
  );
  const currentProfileId = profileResponse.data?.id ?? null;
  const channel =
    (await buildChannelById(supabase, account.org_id, channelId, {
      accountId: account.id,
      profileId: profileResponse.data?.id ?? null,
      messagesLimit: INITIAL_MESSAGES_PAGE_SIZE,
    })) ??
    (await buildChannelByDmKey(supabase, account.org_id, channelId, {
      accountId: account.id,
      profileId: profileResponse.data?.id ?? null,
      messagesLimit: INITIAL_MESSAGES_PAGE_SIZE,
    }));

  if (!channel && currentProfileId) {
    // Someone in this workspace, from apps/api (ADR-038 4f).
    const dmProfile = (
      await buildUserProfilesByIds(supabase, account.org_id, [channelId])
    ).get(channelId);
    if (dmProfile) {
      const opened = await ensureDirectMessage(supabase, {
        orgId: account.org_id,
        profileId: currentProfileId,
        otherProfileId: dmProfile.ids.id,
      });
      if (!opened) return <CannotMessage homePath={dashboardPath} />;
      redirect(`${dashboardPath}/dm/${opened.channelId}`);
    }
  }

  if (!channel) {
    notFound();
  }
  const orgAccessRequest = getOrgAccess(account.org_id);
  const accessRequest = getConversationAccess(supabase, {
    orgId: account.org_id,
    channelId: channel.ids.id,
    profileId: profileResponse.data?.id ?? null,
  });
  const originRequest =
    channel.basics.kind === 'group_dm' && currentProfileId
      ? getGroupOrigin(supabase, {
          orgId: account.org_id,
          channelId: channel.ids.id,
          profileId: currentProfileId,
        })
      : null;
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
    groupMessagesEnabled,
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
    enableGroupMessages.run({ identify }),
  ]);

  const threadReplyFocus = resolveThreadReplyFocusParams(
    await searchParams,
    threadReplyFocusEnabled,
  );
  const orgAccess = await orgAccessRequest;
  const access = await accessRequest;
  // Staff who can edit conversations get a link to the admin editor in the ⋯ menu.
  const headerMenuLinks = channelMenuLinks(
    orgSlug,
    { id: channel.ids.id, kind: channel.basics.kind },
    orgAccess?.permissions ?? [],
  );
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
        showReviewNotice={isReviewableConversation(channel.basics.kind)}
        enableGroupMessages={groupMessagesEnabled}
        groupStartedFrom={await originRequest}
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
