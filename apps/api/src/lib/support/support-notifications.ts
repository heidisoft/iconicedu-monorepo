import {
  SUPPORT_FIRST_RESPONSE_TARGET_HOURS,
  type SupportRequestCategory,
} from '@iconicedu/shared-types';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { resolveAccountAccess } from '@iconicedu/api/lib/auth/org-access';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type PublishActivityFn = typeof publishActivityEvent;

type RequestRow = {
  id: string;
  org_id: string;
  channel_id: string;
  root_message_id: string | null;
  requester_profile_id: string;
  assignee_profile_id: string | null;
  category: SupportRequestCategory;
};

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new Error(result.error.message);
  return result.data ?? [];
}

/**
 * One profile for each active member who may handle a request in this category: they hold
 * `support.answer`, and `support.confidential` for confidential requests.
 */
export async function listSupportHandlerProfileIds(
  supabase: SupabaseServiceClient,
  orgId: string,
  options: { confidential: boolean },
): Promise<string[]> {
  const roleRows = rowsOf(
    await supabase
      .from('user_roles')
      .select('account_id')
      .eq('org_id', orgId)
      .in('role_key', ['owner', 'admin', 'staff'])
      .is('deleted_at', null)
      .returns<Array<{ account_id: string }>>(),
  );
  const accountIds = [...new Set(roleRows.map((row) => row.account_id))];
  if (!accountIds.length) return [];
  const profiles = rowsOf(
    await supabase
      .from('profiles')
      .select(
        'id, account_id, created_at, account:accounts!profiles_account_id_fkey!inner(status, deleted_at)',
      )
      .eq('org_id', orgId)
      .in('account_id', accountIds)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .returns<
        Array<{
          id: string;
          account_id: string;
          account: { status: string; deleted_at: string | null };
        }>
      >(),
  ).filter((row) => row.account.status === 'active' && !row.account.deleted_at);
  const firstProfile = new Map<string, string>();
  for (const profile of profiles) {
    if (!firstProfile.has(profile.account_id)) {
      firstProfile.set(profile.account_id, profile.id);
    }
  }
  const handlers = await Promise.all(
    [...firstProfile.entries()].map(async ([accountId, profileId]) => {
      const { permissions } = await resolveAccountAccess(supabase, orgId, {
        id: accountId,
      });
      const allowed =
        permissions.includes('support.answer') &&
        (!options.confidential || permissions.includes('support.confidential'));
      return allowed ? profileId : null;
    }),
  );
  return handlers.filter((id): id is string => id !== null);
}

/**
 * Who hears about a support message (ADR-028 §9, TASK-034):
 *
 * - the requester's question, while nobody owns it: everyone who may handle it, once;
 * - the requester's later messages: the assignee and followers;
 * - a staff reply: the requester, the assignee and followers.
 *
 * Never the sender, and never staff who can't see the request.
 */
export async function resolveSupportMessageRecipients(input: {
  supabase: SupabaseServiceClient;
  orgId: string;
  messageId: string;
  senderProfileId: string;
}): Promise<{ requestId: string; recipientIds: string[] } | null> {
  const { data: link, error } = await input.supabase
    .from('support_request_messages')
    .select(
      'request:support_requests!inner(id, org_id, channel_id, root_message_id, requester_profile_id, assignee_profile_id, category)',
    )
    .eq('message_id', input.messageId)
    .maybeSingle<{ request: RequestRow }>();
  if (error) throw new Error(error.message);
  const request = link?.request;
  if (!request || request.org_id !== input.orgId) return null;

  const followers = rowsOf(
    await input.supabase
      .from('support_request_followers')
      .select('profile_id')
      .eq('request_id', request.id)
      .returns<Array<{ profile_id: string }>>(),
  ).map((row) => row.profile_id);
  const fromRequester = input.senderProfileId === request.requester_profile_id;
  const opensUnowned =
    fromRequester &&
    !request.assignee_profile_id &&
    request.root_message_id === input.messageId;

  const staff = new Set<string>(followers);
  if (request.assignee_profile_id) staff.add(request.assignee_profile_id);
  const confidential = request.category === 'confidential';
  const handlers =
    opensUnowned || confidential
      ? new Set(
          await listSupportHandlerProfileIds(input.supabase, input.orgId, {
            confidential,
          }),
        )
      : null;
  if (opensUnowned) handlers!.forEach((id) => staff.add(id));
  if (confidential) {
    // Someone may have followed it before it became confidential.
    for (const id of [...staff]) if (!handlers!.has(id)) staff.delete(id);
  }

  const recipients = new Set(staff);
  if (!fromRequester) recipients.add(request.requester_profile_id);
  recipients.delete(input.senderProfileId);
  return { requestId: request.id, recipientIds: [...recipients] };
}

/** Publishes a support message to the people above, in place of the channel's audience. */
export async function publishSupportMessageActivity(input: {
  supabase: SupabaseServiceClient;
  publishActivity?: PublishActivityFn;
  orgId: string;
  channelId: string;
  channelTopic: string | null;
  senderProfileId: string;
  senderName: string;
  messageId: string;
  content: string;
  threadId: string | null;
  threadReply: boolean;
  now: string;
}): Promise<{ recipientCount: number }> {
  const resolved = await resolveSupportMessageRecipients(input);
  if (!resolved || !resolved.recipientIds.length) return { recipientCount: 0 };
  const publish = input.publishActivity ?? publishActivityEvent;
  const payload = {
    channelId: input.channelId,
    messageId: input.messageId,
    senderName: input.senderName,
    content: input.content,
    threadId: input.threadId,
    threadReply: input.threadReply,
    supportRequestId: resolved.requestId,
    learningSpaceId: null,
    learningSpaceTitle: null,
    channelTopic: input.channelTopic,
    channelRouteKind: 'channel',
  };
  if (input.threadReply) {
    for (const recipientId of resolved.recipientIds) {
      await publish({
        supabase: input.supabase,
        orgId: input.orgId,
        eventType: 'message.thread_reply.posted',
        occurredAt: input.now,
        sourceKind: 'profile',
        actorProfileId: input.senderProfileId,
        scope: { kind: 'user', userId: recipientId },
        objectRef: { kind: 'message', id: input.messageId },
        audienceRules: [{ kind: 'users_only', userIds: [recipientId] }],
        payload,
        dedupeKey: `message.thread-reply:${input.messageId}:${recipientId}`,
        createdBy: input.senderProfileId,
      });
    }
  } else {
    await publish({
      supabase: input.supabase,
      orgId: input.orgId,
      eventType: 'message.posted',
      occurredAt: input.now,
      sourceKind: 'profile',
      actorProfileId: input.senderProfileId,
      scope: { kind: 'channel', channelId: input.channelId },
      objectRef: { kind: 'message', id: input.messageId },
      audienceRules: [{ kind: 'users_only', userIds: resolved.recipientIds }],
      payload,
      dedupeKey: `message.posted:${input.messageId}`,
      createdBy: input.senderProfileId,
    });
  }
  return { recipientCount: resolved.recipientIds.length };
}

/**
 * Requests nobody has answered within the response target remind everyone who may handle
 * them, once. Claimed by setting `overdue_notified_at` first, so two runs can't both send.
 */
export async function notifyOverdueSupportRequests(input: {
  supabase: SupabaseServiceClient;
  publishActivity?: PublishActivityFn;
  now?: Date;
}): Promise<number> {
  const now = input.now ?? new Date();
  const cutoff = new Date(
    now.getTime() - SUPPORT_FIRST_RESPONSE_TARGET_HOURS * 60 * 60 * 1000,
  ).toISOString();
  const { data, error } = await input.supabase
    .from('support_requests')
    .update({ overdue_notified_at: now.toISOString() })
    .is('first_response_at', null)
    .is('overdue_notified_at', null)
    .neq('status', 'resolved')
    .not('root_message_id', 'is', null)
    .lt('created_at', cutoff)
    .select(
      'id, org_id, channel_id, root_message_id, requester_profile_id, assignee_profile_id, category',
    )
    .returns<RequestRow[]>();
  if (error) throw new Error(error.message);
  const publish = input.publishActivity ?? publishActivityEvent;
  let sent = 0;
  for (const request of data ?? []) {
    const recipients = await listSupportHandlerProfileIds(
      input.supabase,
      request.org_id,
      {
        confidential: request.category === 'confidential',
      },
    );
    if (!recipients.length) continue;
    const hours = SUPPORT_FIRST_RESPONSE_TARGET_HOURS;
    await publish({
      supabase: input.supabase,
      orgId: request.org_id,
      eventType: 'message.posted',
      occurredAt: now.toISOString(),
      sourceKind: 'system',
      actorProfileId: request.requester_profile_id,
      scope: { kind: 'channel', channelId: request.channel_id },
      objectRef: { kind: 'message', id: request.root_message_id! },
      audienceRules: [{ kind: 'users_only', userIds: recipients }],
      payload: {
        channelId: request.channel_id,
        messageId: request.root_message_id,
        senderName: 'Support',
        content: `A support request has had no reply for ${hours} hours.`,
        threadId: null,
        threadReply: false,
        supportRequestId: request.id,
        supportOverdue: true,
        channelRouteKind: 'channel',
      },
      dedupeKey: `support.overdue:${request.id}`,
      createdBy: null,
    });
    sent += 1;
  }
  return sent;
}
