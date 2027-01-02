import { mayAnswerSupportRequest } from '@iconicedu/api/lib/auth/team-access';
import {
  SUPPORT_FIRST_RESPONSE_TARGET_HOURS,
  type SupportRequestCategory,
} from '@iconicedu/shared-types';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { listPermissionHolders } from '@iconicedu/api/lib/org/permission-holders';
import {
  familyIdsOfProfiles,
  resolveDedicatedRecipients,
  resolveTutorHomeRecipients,
} from '@iconicedu/api/lib/staff-assignments/dedicated-recipients';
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
  const holders = await listPermissionHolders(
    supabase,
    orgId,
    options.confidential
      ? ['support.answer', 'support.confidential']
      : ['support.answer'],
  );
  return holders.map((holder) => holder.profileId);
}

async function isAvailableStaff(
  supabase: SupabaseServiceClient,
  orgId: string,
  profileId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_available_org_staff', {
    _org_id: orgId,
    _profile_id: profileId,
  });
  if (error) throw new Error(error.message);
  return data === true;
}

/**
 * Who hears about a support message (ADR-028 §9, TASK-034):
 *
 * - the requester's question: their family's dedicated staff who answer support, or a
 *   tutor's home team (ADR-036 §10), its owner (ADR-029) and its followers, who include
 *   the team its category goes to (ADR-036 §9); with none of them, everyone who may
 *   handle it;
 * - the requester's later messages: the assignee and followers. While the assignee is away
 *   or suspended, or when the request has nobody, the same people as for a new question,
 *   so nothing waits for someone who isn't there;
 * - a staff reply: the requester, the assignee and followers.
 *
 * Never the sender, and never staff who can't see the request. A confidential question
 * ignores dedicated staff, as it may be about them.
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
  const confidential = request.category === 'confidential';
  const opens = fromRequester && request.root_message_id === input.messageId;
  const ownerAbsent =
    fromRequester && request.assignee_profile_id
      ? !(await isAvailableStaff(
          input.supabase,
          input.orgId,
          request.assignee_profile_id,
        ))
      : false;
  const needsCover =
    ownerAbsent ||
    (fromRequester && !opens && !request.assignee_profile_id && !followers.length);
  const dedicated =
    (opens || needsCover) && !confidential
      ? (await requesterStaff(input.supabase, input.orgId, request)).filter(
          (id) => id !== input.senderProfileId,
        )
      : [];
  const tellEveryone =
    ((opens && !request.assignee_profile_id && !followers.length) || needsCover) &&
    !dedicated.length;

  const staff = new Set<string>([...followers, ...dedicated]);
  if (request.assignee_profile_id && !ownerAbsent) {
    staff.add(request.assignee_profile_id);
  }
  const handlers =
    tellEveryone || confidential
      ? new Set(
          await listSupportHandlerProfileIds(input.supabase, input.orgId, {
            confidential,
          }),
        )
      : null;
  if (tellEveryone) handlers!.forEach((id) => staff.add(id));
  if (confidential) {
    // Someone may have followed it before it became confidential.
    for (const id of [...staff]) if (!handlers!.has(id)) staff.delete(id);
  }

  // Only staff who may open it now: a category kept to its team leaves out the family's
  // home team and the role's other holders (ADR-037).
  const recipients = await mayOpenRequest(input.supabase, input.orgId, request.id, staff);
  if (!fromRequester) recipients.add(request.requester_profile_id);
  recipients.delete(input.senderProfileId);
  return { requestId: request.id, recipientIds: [...recipients] };
}

/** The staff of these who may answer the request (role, routing or team). */
async function mayOpenRequest(
  supabase: SupabaseServiceClient,
  orgId: string,
  requestId: string,
  profileIds: ReadonlySet<string>,
): Promise<Set<string>> {
  if (!profileIds.size) return new Set();
  const people = rowsOf(
    await supabase
      .from('profiles')
      .select('id, account:accounts!profiles_account_id_fkey!inner(auth_user_id)')
      .eq('org_id', orgId)
      .in('id', [...profileIds])
      .returns<Array<{ id: string; account: { auth_user_id: string | null } }>>(),
  );
  const allowed = new Set<string>();
  for (const person of people) {
    const authUserId = person.account?.auth_user_id;
    if (authUserId && (await mayAnswerSupportRequest(authUserId, orgId, requestId)))
      allowed.add(person.id);
  }
  return allowed;
}

/** The requester's family's dedicated staff, or with no family their home team as a tutor. */
async function requesterStaff(
  supabase: SupabaseServiceClient,
  orgId: string,
  request: RequestRow,
): Promise<string[]> {
  const lookup = () =>
    familyIdsOfProfiles(supabase, orgId, [request.requester_profile_id]);
  // A failed lookup is left to resolveDedicatedRecipients(), which then tells everyone.
  const families = await lookup().catch(() => null);
  if (families && !families.length) {
    return resolveTutorHomeRecipients({
      supabase,
      orgId,
      tutorProfileId: request.requester_profile_id,
      permission: 'support.answer',
    });
  }
  return resolveDedicatedRecipients({
    supabase,
    orgId,
    permission: 'support.answer',
    families: async () => families ?? lookup(),
  });
}

/**
 * Tells the people a request was just given to, as followers, that it moved into their
 * team's category (ADR-036 §9). One notice each, once for each request and person.
 */
export async function publishSupportRoutedNotices(input: {
  supabase: SupabaseServiceClient;
  publishActivity?: PublishActivityFn;
  orgId: string;
  requestId: string;
  category: SupportRequestCategory;
  teamName: string;
  requesterName: string | null;
  recipientIds: string[];
  actorProfileId: string;
}): Promise<{ recipientCount: number }> {
  const publish = input.publishActivity ?? publishActivityEvent;
  const recipients = [...new Set(input.recipientIds)].filter(
    (id) => id !== input.actorProfileId,
  );
  for (const recipientId of recipients) {
    await publish({
      supabase: input.supabase,
      orgId: input.orgId,
      eventType: 'support.request.routed',
      sourceKind: 'profile',
      actorProfileId: input.actorProfileId,
      scope: { kind: 'user', userId: recipientId },
      audienceRules: [{ kind: 'users_only', userIds: [recipientId] }],
      payload: {
        supportRequestId: input.requestId,
        category: input.category,
        teamName: input.teamName,
        requesterName: input.requesterName,
      },
      dedupeKey: `support.request.routed:${input.requestId}:${input.category}:${recipientId}`,
      createdBy: input.actorProfileId,
    });
  }
  return { recipientCount: recipients.length };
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
