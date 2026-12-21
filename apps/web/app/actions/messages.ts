'use server';

import {
  toMessageSendRejection,
  type MessageSendRejection,
} from '@iconicedu/web/lib/messages/message-send-rejection';

import type {
  MessageAcknowledgementsVM,
  MessageEditTextInput,
  MessageReportReason,
  MessageSendFileInput,
  MessageSendFilesInput,
  MessageSendTextInput,
  MessageToggleSavedInput,
  MessageToggleReactionInput,
  MessageVM,
} from '@iconicedu/shared-types';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { createSupabaseServiceClient } from '@iconicedu/web/lib/supabase/service';
import { requireAuthedUser } from '@iconicedu/web/lib/auth/requireAuthedUser';
import { ApiHttpError, createApiClient } from '../../lib/api/http-client';
import { resolveEffectiveProfileForAuthUserInOrg } from '@iconicedu/web/lib/family-view/effective-profile';
import { buildMessageById } from '@iconicedu/web/lib/messages/builders/message.builder';

type SupabaseServiceClient = ReturnType<typeof createSupabaseServiceClient>;

async function resolveEffectiveMessageActor(input: {
  supabase: SupabaseClient;
  authUserId: string;
  orgId: string;
}) {
  const resolution = await resolveEffectiveProfileForAuthUserInOrg(input.supabase, {
    authUserId: input.authUserId,
    orgId: input.orgId,
  });

  return {
    account: resolution.account,
    profile: resolution.effectiveProfile,
  };
}

async function recallMessageActivities(input: {
  serviceSupabase: SupabaseServiceClient;
  orgId: string;
  messageId: string;
  actorProfileId: string;
  now: string;
}) {
  const eventIdsResponse = await input.serviceSupabase
    .from('activity_events')
    .select('id')
    .eq('org_id', input.orgId)
    .contains('object_ref', { kind: 'message', id: input.messageId })
    .is('deleted_at', null)
    .returns<Array<{ id: string }>>();

  if (eventIdsResponse.error) {
    throw new Error(eventIdsResponse.error.message);
  }

  const eventIds = (eventIdsResponse.data ?? []).map((row) => row.id);
  if (!eventIds.length) {
    return;
  }

  const softDeleteAudit = {
    deleted_at: input.now,
    deleted_by: input.actorProfileId,
    updated_at: input.now,
    updated_by: input.actorProfileId,
  };

  const deleteEventsResponse = await input.serviceSupabase
    .from('activity_events')
    .update(softDeleteAudit)
    .eq('org_id', input.orgId)
    .in('id', eventIds)
    .is('deleted_at', null);

  if (deleteEventsResponse.error) {
    throw new Error(deleteEventsResponse.error.message);
  }

  const itemIdsResponse = await input.serviceSupabase
    .from('activity_feed_items')
    .select('id')
    .eq('org_id', input.orgId)
    .in('source_event_id', eventIds)
    .is('deleted_at', null)
    .returns<Array<{ id: string }>>();

  if (itemIdsResponse.error) {
    throw new Error(itemIdsResponse.error.message);
  }

  const itemIds = (itemIdsResponse.data ?? []).map((row) => row.id);
  if (!itemIds.length) {
    return;
  }

  const deleteItemsResponse = await input.serviceSupabase
    .from('activity_feed_items')
    .update(softDeleteAudit)
    .eq('org_id', input.orgId)
    .in('id', itemIds)
    .is('deleted_at', null);

  if (deleteItemsResponse.error) {
    throw new Error(deleteItemsResponse.error.message);
  }
}

/** Sends through apps/api, which decides whether the person may post here. */
async function sendThroughApi(
  path: '/messages/text' | '/messages/file' | '/messages/files',
  input: MessageSendTextInput | MessageSendFileInput | MessageSendFilesInput,
): Promise<MessageVM | MessageSendRejection> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  let created: { id: string } | MessageVM;
  try {
    created = await createApiClient(supabase).post<{ id: string } | MessageVM>(
      path,
      input,
    );
  } catch (error) {
    return toMessageSendRejection(error);
  }
  const createdMessageId = 'id' in created ? created.id : created.ids?.id;
  if (!createdMessageId) {
    throw new Error('API did not return a message id');
  }

  const message = await buildMessageById(
    supabase,
    actor.account.org_id,
    createdMessageId,
    { accountId: actor.account.id, profileId: actor.profile.id },
  );
  if (!message) {
    throw new Error('Message created but could not be loaded');
  }
  return message;
}

export async function sendTextMessageAction(
  input: MessageSendTextInput,
): Promise<MessageVM | MessageSendRejection> {
  return sendThroughApi('/messages/text', input);
}

export async function sendFileMessageAction(
  input: MessageSendFileInput,
): Promise<MessageVM | MessageSendRejection> {
  return sendThroughApi('/messages/file', input);
}

export async function sendFilesMessageAction(
  input: MessageSendFilesInput,
): Promise<MessageVM | MessageSendRejection> {
  return sendThroughApi('/messages/files', input);
}

/** Collapses or shows the person's own message; apps/api checks that it is theirs. */
export async function toggleHiddenMessageAction(input: {
  messageId: string;
  orgId: string;
  isHidden: boolean;
}): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  await createApiClient(supabase).patch(
    `/messages/${encodeURIComponent(input.messageId)}/hidden`,
    { orgId: input.orgId, profileId: actor.profile.id, isHidden: input.isHidden },
  );
}

/** "I've read this" on an announcement, or taking it back. */
export async function setMessageAcknowledgementAction(input: {
  orgId: string;
  messageId: string;
  acknowledged: boolean;
}): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  await createApiClient(supabase).post(
    `/messages/${encodeURIComponent(input.messageId)}/acknowledgement`,
    { orgId: input.orgId, profileId: actor.profile.id, acknowledged: input.acknowledged },
  );
}

/** Who confirmed reading an announcement; the API allows its poster and moderators. */
export async function listMessageAcknowledgementsAction(input: {
  orgId: string;
  messageId: string;
}): Promise<MessageAcknowledgementsVM> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  const query = new URLSearchParams({ orgId: input.orgId, profileId: actor.profile.id });
  return createApiClient(supabase).get<MessageAcknowledgementsVM>(
    `/messages/${encodeURIComponent(input.messageId)}/acknowledgements?${query}`,
  );
}

/** Leaves an open channel or a group message; apps/api refuses automatic channels. */
export async function leaveChannelAction(input: {
  orgId: string;
  channelId: string;
}): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  await createApiClient(supabase).post(
    `/channels/${encodeURIComponent(input.channelId)}/leave`,
    { orgId: input.orgId, profileId: actor.profile.id },
  );
}

/**
 * Adds the person to a channel they may join. A refusal comes back in words, with
 * `agree_first` when a community's rules have to be agreed to.
 */
export async function joinChannelAction(input: {
  orgId: string;
  channelId: string;
  agreedToRules?: boolean;
}): Promise<{ reason: string | null; message: string } | null> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  try {
    await createApiClient(supabase).post(
      `/channels/${encodeURIComponent(input.channelId)}/join`,
      {
        orgId: input.orgId,
        profileId: actor.profile.id,
        ...(input.agreedToRules ? { agreedToRules: true } : {}),
      },
    );
    return null;
  } catch (error) {
    const { reason, message } = toMessageSendRejection(error);
    return { reason: reason ?? null, message };
  }
}

export async function toggleMessageReactionAction(
  input: MessageToggleReactionInput,
): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });

  if (!input.emoji?.trim()) {
    throw new Error('Emoji is required');
  }

  const api = createApiClient(supabase);
  const reactionResponse = await supabase
    .from('message_reactions')
    .select('id')
    .eq('org_id', input.orgId)
    .eq('message_id', input.messageId)
    .eq('account_id', actor.account.id)
    .eq('emoji', input.emoji)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>();

  if (reactionResponse.data?.id) {
    await api.delete('/reactions', {
      orgId: input.orgId,
      messageId: input.messageId,
      emoji: input.emoji,
      accountId: actor.account.id,
      profileId: actor.profile.id,
    });
    return;
  }

  await api.post('/reactions', {
    orgId: input.orgId,
    messageId: input.messageId,
    emoji: input.emoji,
    accountId: actor.account.id,
    profileId: actor.profile.id,
  });
}

export async function deleteMessageAction(input: {
  messageId: string;
  orgId: string;
}): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const serviceSupabase = createSupabaseServiceClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });

  // apps/api decides who may delete: the sender, or someone whose role has
  // `messages.moderate`, and it records moderated deletions in the audit log.
  await createApiClient(supabase).delete(
    `/messages/${encodeURIComponent(input.messageId)}`,
    { orgId: input.orgId, profileId: actor.profile.id },
  );

  await recallMessageActivities({
    serviceSupabase,
    orgId: input.orgId,
    messageId: input.messageId,
    actorProfileId: actor.profile.id,
    now: new Date().toISOString(),
  });
}

/** Hides someone's community posts and closes direct messages between the two. */
export async function blockMemberAction(input: {
  orgId: string;
  profileId: string;
}): Promise<{ error: string | null }> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  try {
    await createApiClient(supabase).post('/community/blocks', {
      orgId: input.orgId,
      profileId: actor.profile.id,
      blockedProfileId: input.profileId,
    });
    return { error: null };
  } catch (error) {
    if (error instanceof ApiHttpError && error.status < 500) {
      return { error: error.message };
    }
    return { error: 'Could not block them. Try again.' };
  }
}

/** Reports a message to the academy. The words of a refusal come back, not an exception. */
export async function reportMessageAction(input: {
  orgId: string;
  messageId: string;
  reason: MessageReportReason;
  note: string;
}): Promise<{ error: string | null }> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });
  try {
    await createApiClient(supabase).post('/message-reports', {
      ...input,
      profileId: actor.profile.id,
    });
    return { error: null };
  } catch (error) {
    return {
      error:
        error instanceof Error && error.message
          ? error.message
          : 'The report could not be sent. Try again.',
    };
  }
}

export async function toggleSavedMessageAction(
  input: MessageToggleSavedInput,
): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });

  const messageResponse = await supabase
    .from('messages')
    .select('id, org_id, channel_id')
    .eq('id', input.messageId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string; org_id: string; channel_id: string }>();

  if (!messageResponse.data || messageResponse.data.org_id !== input.orgId) {
    throw new Error('Message not found');
  }

  const membershipResponse = await supabase
    .from('channel_members')
    .select('id')
    .eq('org_id', input.orgId)
    .eq('channel_id', messageResponse.data.channel_id)
    .eq('profile_id', actor.profile.id)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>();

  if (!membershipResponse.data) {
    throw new Error('Unauthorized');
  }

  const now = new Date().toISOString();

  if (input.isSaved) {
    const upsertResponse = await supabase.from('message_saves').upsert(
      {
        org_id: input.orgId,
        message_id: input.messageId,
        channel_id: messageResponse.data.channel_id,
        profile_id: actor.profile.id,
        created_at: now,
        created_by: actor.profile.id,
        updated_at: now,
        updated_by: actor.profile.id,
        deleted_at: null,
        deleted_by: null,
      },
      {
        onConflict: 'org_id,message_id,profile_id',
      },
    );

    if (upsertResponse.error) {
      throw new Error(upsertResponse.error.message);
    }

    return;
  }

  const unsaveResponse = await supabase
    .from('message_saves')
    .update({
      deleted_at: now,
      deleted_by: actor.profile.id,
      updated_at: now,
      updated_by: actor.profile.id,
    })
    .eq('org_id', input.orgId)
    .eq('message_id', input.messageId)
    .eq('profile_id', actor.profile.id)
    .is('deleted_at', null);

  if (unsaveResponse.error) {
    throw new Error(unsaveResponse.error.message);
  }
}

export async function editTextMessageAction(
  input: MessageEditTextInput,
): Promise<MessageVM> {
  const supabase = await createSupabaseServerClient();
  const authUser = await requireAuthedUser(supabase);
  const actor = await resolveEffectiveMessageActor({
    supabase,
    authUserId: authUser.id,
    orgId: input.orgId,
  });

  const content = input.content.trim();
  if (!content) {
    throw new Error('Message text is required');
  }

  // Routed through the API (not a direct Supabase write) because ownership here
  // must account for family-link-authorized guardian edits on a child's message,
  // which apps/api's resolveWritableProfile already handles — the RLS policy on
  // message_text only recognizes literal auth-user profile ownership.
  const api = createApiClient(supabase);
  await api.patch(`/messages/${input.messageId}/text`, {
    ...input,
    content,
  });

  const updatedVM = await buildMessageById(supabase, input.orgId, input.messageId, {
    accountId: actor.account.id,
    profileId: actor.profile.id,
  });
  if (!updatedVM) {
    throw new Error('Unable to load updated message');
  }
  return updatedVM;
}
