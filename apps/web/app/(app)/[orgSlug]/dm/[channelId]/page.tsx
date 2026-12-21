import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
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

import { getProfileById } from '@iconicedu/web/lib/profile/queries/profiles.query';
import { ensureDirectMessage } from '@iconicedu/web/lib/channels/ensure-direct-message';
import { CannotMessage } from '@iconicedu/web/app/(app)/[orgSlug]/dm/cannot-message';
import {
  buildChannelByDmKey,
  buildChannelById,
} from '@iconicedu/web/lib/channels/builders/channel.builder';
import { isStaffObserverReadOnlyChannel } from '@iconicedu/web/lib/channels/read-only';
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
    const profileByIdResponse = await getProfileById(supabase, channelId);
    const dmProfile = profileByIdResponse.data;
    if (dmProfile && dmProfile.org_id === account.org_id) {
      const opened = await ensureDirectMessage(supabase, {
        orgId: account.org_id,
        profileId: currentProfileId,
        otherProfileId: dmProfile.id,
      });
      if (!opened) return <CannotMessage homePath={dashboardPath} />;
      redirect(`${dashboardPath}/dm/${opened.channelId}`);
    }
  }

  if (!channel) {
    notFound();
  }
  const orgAccessRequest = getOrgAccess(account.org_id);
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
  ]);

  const participantAccountIds = new Set(
    (channel.collections.participants ?? []).map(
      (participant) => participant.ids.accountId,
    ),
  );
  const guardianChildAccountIds = new Set(
    currentUserProfile?.kind === 'guardian'
      ? (currentUserProfile.children?.items ?? []).map((child) => child.ids.accountId)
      : [],
  );
  const hasGuardianInChannel = participantAccountIds.has(account.id);
  const hasChildInChannel = Array.from(guardianChildAccountIds).some((childAccountId) =>
    participantAccountIds.has(childAccountId),
  );
  const isSupervisedReadOnly =
    currentUserProfile?.kind === 'guardian' &&
    (channel.basics.kind === 'dm' || channel.basics.kind === 'group_dm') &&
    !hasGuardianInChannel &&
    hasChildInChannel;
  const threadReplyFocus = resolveThreadReplyFocusParams(
    await searchParams,
    threadReplyFocusEnabled,
  );
  const orgAccess = await orgAccessRequest;
  const isStaffReadOnly = isStaffObserverReadOnlyChannel(
    channel,
    account.id,
    currentUserProfile,
    orgAccess?.permissions,
  );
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
        readOnly={isSupervisedReadOnly || isStaffReadOnly}
        showCreateMessageTypeButton={showCreateMessageTypeButton}
        showAiRefine={showAiRefine}
        showAiSuggestedReplies={showAiSuggestedReplies}
        enableMessagePinning={showMessagePinning}
        canModerateMessages={orgAccess?.permissions.includes('messages.moderate')}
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
