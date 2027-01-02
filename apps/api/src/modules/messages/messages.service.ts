import { recallMessageActivities } from '@iconicedu/api/lib/activity/recall-message-activities';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  RawMessageRow,
  RawSenderProfile,
  AudienceRuleVM,
  FeedScopeVM,
  MessageVM,
  MessageEditTextInput,
  MessageMentionVM,
  MessageSendFileInput,
  MessageSendFilesInput,
  MessageSendTextInput,
  ReactionVM,
  ThreadVM,
} from '@iconicedu/shared-types';
import {
  CONVERSATION_REFUSAL_MESSAGES,
  MESSAGE_EDIT_WINDOW_MINUTES,
} from '@iconicedu/shared-types';
import {
  buildSenderProfile,
  mapRowToMessageVM,
  extractFirstUrl,
  fetchLinkPreviewMetadata,
  isSafeLinkPreviewUrl,
} from '@iconicedu/utils';
import {
  fetchLinkPreviewFrom,
  resolveLinkPreviewHost,
} from '@iconicedu/api/lib/messages/link-preview-dns';
import {
  resolveActivityChannelContext,
  resolveVisibilityAudienceFromMessageRow,
} from '@iconicedu/api/lib/messages/message-activity';
import {
  channelsOfHiddenRows,
  filterVisibleMessageRows,
} from '@iconicedu/api/lib/messages/message-visibility';
import {
  enforceMessageAudiencePolicy,
  isMessageAudienceReviewer,
} from '@iconicedu/api/lib/messages/message-audience-policy';
import { resolveAccountAccess } from '@iconicedu/api/lib/auth/org-access';
import { mayAnswerSupportRequest } from '@iconicedu/api/lib/auth/team-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import {
  assertCommunityEditAllowed,
  assertFilesAllowed,
  holdOrAllowCommunityPost,
} from '@iconicedu/api/lib/community/community-posts';
import {
  assertConfidentialAllowed,
  joinsConfidentialRequest,
} from '@iconicedu/api/lib/support/confidential-questions';
import { listSupportHandlerProfileIds } from '@iconicedu/api/lib/support/support-notifications';
import { enforceRateLimit } from '@iconicedu/api/lib/org/rate-limit';
import { loadOrgMemberPolicies } from '@iconicedu/api/lib/org/member-policies';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  resolveActingProfile,
  type ActingProfile,
} from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { assertConversationAccess } from '@iconicedu/api/lib/conversations/conversation-access';
import {
  assertNoticeAllowed,
  withAcknowledgements,
} from '@iconicedu/api/modules/messages/message-acknowledgements';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  apiFeatureFlagKeys,
  evaluateApiBooleanFlag,
} from '@iconicedu/api/lib/flags/feature-flags';

const BASE_MESSAGE_SELECT = `
  id, org_id, channel_id, sender_profile_id, visibility_type, visibility_user_ids, type, created_at, updated_at, thread_parent_id, is_edited, edited_at, is_urgent, asks_acknowledgement,
  sender:profiles!sender_profile_id(id, display_name, first_name, last_name, avatar_url, avatar_seed, kind, timezone, ui_theme_key)
`;

// Preview replies also need thread_id: older replies name their parent only
// through their thread.
const THREAD_PREVIEW_SELECT = `
  id, org_id, channel_id, sender_profile_id, visibility_type, visibility_user_ids, type, created_at, updated_at, thread_parent_id, thread_id, is_edited, edited_at, is_urgent, asks_acknowledgement,
  sender:profiles!sender_profile_id(id, display_name, first_name, last_name, avatar_url, avatar_seed, kind, timezone, ui_theme_key)
`;

export const TYPE_TABLE: Record<string, string> = {
  text: 'message_text',
  image: 'message_image',
  file: 'message_file',
  'audio-recording': 'message_audio_recording',
  'link-preview': 'message_link_preview',
  'lesson-assignment': 'message_lesson_assignment',
  'homework-submission': 'message_homework_submission',
  'progress-update': 'message_progress_update',
  'event-reminder': 'message_event_reminder',
  'session-summary': 'message_session_summary',
  'session-complete': 'message_session_complete',
  'session-booking': 'message_session_booking',
  'payment-reminder': 'message_payment_reminder',
  'feedback-request': 'message_feedback_request',
};

type RawThreadRow = {
  id: string;
  org_id: string;
  channel_id: string;
  parent_message_id: string;
  snippet: string | null;
  author_id: string | null;
  author_name: string | null;
  message_count: number | null;
  last_reply_at: string | null;
  created_at: string;
};

type RawThreadParticipantRow = {
  thread_id: string;
  profile: RawSenderProfile | null;
};

type RawReadStateByThreadRow = {
  thread_id: string;
  channel_id: string | null;
  last_read_message_id: string | null;
  last_read_at: string | null;
  unread_count: number | null;
};

type ActivityChannelContext = Awaited<ReturnType<typeof resolveActivityChannelContext>>;

type HomeworkMessageIntent = {
  kind: 'homework' | 'lesson';
  cleanedContent: string;
  description: string;
  title: string;
  dueAt: string;
  subject: string;
};

function buildWritableProfileDisplayName(profile: ActingProfile) {
  const displayName = profile.display_name?.trim();
  if (displayName) {
    return displayName;
  }

  const fullName = [profile.first_name?.trim(), profile.last_name?.trim()]
    .filter((value): value is string => Boolean(value))
    .join(' ')
    .trim();

  return fullName || 'Someone';
}

/**
 * A private message only notifies and highlights people who can read it, so
 * mentions of channel members outside the audience are dropped.
 */
export function restrictMentionsToAudience(
  mentions: MessageMentionVM[],
  visibility: { visibility_type?: string | null; visibility_user_ids?: string[] | null },
): MessageMentionVM[] {
  if (visibility.visibility_type !== 'specific-users') return mentions;
  const audience = new Set(visibility.visibility_user_ids ?? []);
  return mentions.filter((mention) => audience.has(mention.profileId));
}

export function sanitizeMentions(
  content: string,
  mentions: MessageMentionVM[] | undefined,
  allowedProfileIds: Set<string>,
  currentProfileId: string,
): MessageMentionVM[] {
  if (!mentions?.length) {
    return [];
  }

  const seen = new Set<string>();

  return mentions.filter((mention) => {
    if (!mention?.profileId || mention.profileId === currentProfileId) {
      return false;
    }
    if (!allowedProfileIds.has(mention.profileId)) {
      return false;
    }
    if (
      typeof mention.displayName !== 'string' ||
      typeof mention.start !== 'number' ||
      typeof mention.end !== 'number'
    ) {
      return false;
    }
    if (
      mention.start < 0 ||
      mention.end <= mention.start ||
      mention.end > content.length
    ) {
      return false;
    }
    if (content.slice(mention.start, mention.end) !== `@${mention.displayName}`) {
      return false;
    }

    const key = `${mention.profileId}:${mention.start}:${mention.end}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function deriveHomeworkMessageIntent(
  content: string,
  activityContext: ActivityChannelContext,
  explicitHomework?: MessageSendTextInput['homework'],
): HomeworkMessageIntent | null {
  if (!explicitHomework) {
    return null;
  }

  return {
    kind: explicitHomework.kind === 'lesson' ? 'lesson' : 'homework',
    cleanedContent: content.trim(),
    description:
      explicitHomework.description?.trim() ||
      content.trim() ||
      'Open the class to review the new assignment.',
    title: explicitHomework.title.trim() || 'Homework assignment',
    dueAt: explicitHomework.dueAt,
    subject:
      explicitHomework.subject?.trim() ||
      activityContext.learningSpaceTitle ||
      activityContext.channelTopic ||
      'Homework',
  };
}

function isValidMessageAssetPath(input: {
  storagePath: string;
  orgId: string;
  channelId: string;
  profileId: string;
}) {
  const segments = input.storagePath.split('/');
  if (segments.length < 5) {
    return false;
  }

  const [orgId, channelId, assetKind, profileId] = segments;
  const allowedAssetKinds = new Set(['files', 'images', 'audio']);

  return (
    orgId === input.orgId &&
    channelId === input.channelId &&
    allowedAssetKinds.has(assetKind) &&
    profileId === input.profileId
  );
}

/**
 * Whether the sender answers support questions (`support.answer`): their replies go in
 * the asker's thread, and they may reply in anyone's. In a request's thread, the request
 * decides: the role, a team it is routed to or that looks after the requester, and only
 * its team when it is kept to the team (ADR-037).
 */
export async function canAnswerSupport(input: {
  supabase: ReturnType<typeof createSupabaseServiceClient>;
  orgId: string;
  accountId: string;
  threadParentId?: string | null;
}): Promise<boolean> {
  if (input.threadParentId) {
    const [request, account] = await Promise.all([
      input.supabase
        .from('support_requests')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('root_message_id', input.threadParentId)
        .maybeSingle<{ id: string }>(),
      input.supabase
        .from('accounts')
        .select('auth_user_id')
        .eq('org_id', input.orgId)
        .eq('id', input.accountId)
        .is('deleted_at', null)
        .maybeSingle<{ auth_user_id: string | null }>(),
    ]);
    if (request.error || account.error)
      throw new Error((request.error ?? account.error)!.message);
    if (request.data) {
      return account.data?.auth_user_id
        ? mayAnswerSupportRequest(account.data.auth_user_id, input.orgId, request.data.id)
        : false;
    }
  }
  const access = await resolveAccountAccess(input.supabase, input.orgId, {
    id: input.accountId,
  });
  return access.permissions.includes('support.answer');
}

/**
 * The staff a support message is addressed to, which its unread counts and mentions follow.
 * For a confidential question, only the people trusted with those, so nobody else gets a
 * badge or a mention for something they can't open.
 */
async function listSupportReaderProfileIds(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  input: {
    orgId: string;
    channelId: string;
    senderProfileId: string;
    confidential?: boolean;
    threadParentId?: string | null;
  },
): Promise<string[]> {
  return (await joinsConfidentialRequest({
    supabase,
    channelId: input.channelId,
    senderProfileId: input.senderProfileId,
    confidential: input.confidential,
    threadParentId: input.threadParentId,
  }))
    ? listSupportHandlerProfileIds(supabase, input.orgId, { confidential: true })
    : listSupportStaffProfileIds(supabase, input.orgId, { includeAdmins: true });
}

async function listSupportStaffProfileIds(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  orgId: string,
  options?: { includeAdmins?: boolean },
): Promise<string[]> {
  const includeAdmins = options?.includeAdmins ?? false;
  const roleKeys = includeAdmins ? ['owner', 'admin', 'staff'] : ['staff'];

  const staffProfilesQuery = supabase
    .from('profiles')
    .select('id')
    .eq('org_id', orgId)
    .eq('kind', 'staff')
    .is('deleted_at', null)
    .returns<Array<{ id: string }>>();

  const roleAccountsQuery = supabase
    .from('user_roles')
    .select('account_id')
    .eq('org_id', orgId)
    .in('role_key', roleKeys)
    .is('deleted_at', null)
    .returns<Array<{ account_id: string }>>();

  const primaryRoleAccountsQuery = includeAdmins
    ? supabase
        .from('accounts')
        .select('id')
        .eq('org_id', orgId)
        .in('primary_role', roleKeys)
        .is('deleted_at', null)
        .returns<Array<{ id: string }>>()
    : Promise.resolve({ data: [] as Array<{ id: string }>, error: null });

  const [staffProfilesResponse, roleAccountsResponse, primaryRoleAccountsResponse] =
    await Promise.all([staffProfilesQuery, roleAccountsQuery, primaryRoleAccountsQuery]);

  if (staffProfilesResponse.error) {
    throw new Error(staffProfilesResponse.error.message);
  }
  if (roleAccountsResponse.error) {
    throw new Error(roleAccountsResponse.error.message);
  }
  if (primaryRoleAccountsResponse.error) {
    throw new Error(primaryRoleAccountsResponse.error.message);
  }

  const roleAccountIds = Array.from(
    new Set([
      ...(roleAccountsResponse.data ?? []).map((row) => row.account_id),
      ...(primaryRoleAccountsResponse.data ?? []).map((row) => row.id),
    ]),
  );

  const profilesByRoleResponse = roleAccountIds.length
    ? await supabase
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .in('account_id', roleAccountIds)
        .is('deleted_at', null)
        .returns<Array<{ id: string }>>()
    : { data: [] as Array<{ id: string }>, error: null };

  if ('error' in profilesByRoleResponse && profilesByRoleResponse.error) {
    throw new Error(profilesByRoleResponse.error.message);
  }

  return Array.from(
    new Set([
      ...(staffProfilesResponse.data ?? []).map((row) => row.id),
      ...(profilesByRoleResponse.data ?? []).map((row) => row.id),
    ]),
  );
}

async function resolveSupportQuestionOwnerProfileId(input: {
  supabase: ReturnType<typeof createSupabaseServiceClient>;
  orgId: string;
  channelId: string;
  threadParentId?: string | null;
  threadId?: string | null;
}): Promise<string | null> {
  if (input.threadParentId) {
    const parentResponse = await input.supabase
      .from('messages')
      .select('id, sender_profile_id, org_id, channel_id')
      .eq('id', input.threadParentId)
      .maybeSingle<{
        id: string;
        sender_profile_id: string;
        org_id: string;
        channel_id: string;
      }>();

    if (parentResponse.error) {
      throw new Error(parentResponse.error.message);
    }

    if (!parentResponse.data) {
      return null;
    }

    if (
      parentResponse.data.org_id !== input.orgId ||
      parentResponse.data.channel_id !== input.channelId
    ) {
      return null;
    }

    return parentResponse.data.sender_profile_id;
  }

  if (!input.threadId) {
    return null;
  }

  const threadResponse = await input.supabase
    .from('threads')
    .select('id, parent_message_id, org_id, channel_id')
    .eq('id', input.threadId)
    .maybeSingle<{
      id: string;
      parent_message_id: string | null;
      org_id: string;
      channel_id: string;
    }>();

  if (threadResponse.error) {
    throw new Error(threadResponse.error.message);
  }
  if (!threadResponse.data?.parent_message_id) {
    return null;
  }
  if (
    threadResponse.data.org_id !== input.orgId ||
    threadResponse.data.channel_id !== input.channelId
  ) {
    return null;
  }

  const parentResponse = await input.supabase
    .from('messages')
    .select('id, sender_profile_id')
    .eq('id', threadResponse.data.parent_message_id)
    .maybeSingle<{ id: string; sender_profile_id: string }>();

  if (parentResponse.error) {
    throw new Error(parentResponse.error.message);
  }

  return parentResponse.data?.sender_profile_id ?? null;
}

function buildSupportVisibilityFields(input: {
  isSupportChannel: boolean;
  isStaffSender: boolean;
  isThreadReply: boolean;
  currentProfileId: string;
  questionOwnerProfileId?: string | null;
  privilegedProfileIds?: string[];
}) {
  if (!input.isSupportChannel) {
    return { visibility_type: 'all' as const };
  }

  if (!input.isThreadReply) {
    if (input.isStaffSender) {
      throw new Error(
        'Support staff must reply in a thread. Top-level support posts are not allowed.',
      );
    }
    const visibleProfileIds = Array.from(
      new Set([input.currentProfileId, ...(input.privilegedProfileIds ?? [])]),
    );
    return {
      visibility_type: 'specific-users' as const,
      visibility_user_ids: visibleProfileIds,
    };
  }

  const ownerId = input.questionOwnerProfileId;
  if (!ownerId) {
    throw new Error('Unable to resolve support question owner for threaded reply.');
  }

  if (!input.isStaffSender && input.currentProfileId !== ownerId) {
    throw new Error('Only support staff or the question owner can reply in this thread.');
  }

  return {
    visibility_type: 'specific-users' as const,
    visibility_user_ids: Array.from(
      new Set([ownerId, ...(input.privilegedProfileIds ?? [])]),
    ),
  };
}

export async function resolveChannelAudienceVisibility(input: {
  serviceSupabase: ReturnType<typeof createSupabaseServiceClient>;
  activityContext: ActivityChannelContext;
  orgId: string;
  channelId: string;
  senderProfileId: string;
  threadParentId?: string | null;
  replyToMessageId?: string | null;
  requestedProfileIds?: unknown;
  supportVisibility: {
    visibility_type: 'all' | 'specific-users';
    visibility_user_ids?: string[];
  };
}) {
  if (
    input.requestedProfileIds !== undefined &&
    input.requestedProfileIds !== null &&
    (!Array.isArray(input.requestedProfileIds) ||
      input.requestedProfileIds.some((id) => typeof id !== 'string'))
  ) {
    throw new BadRequestException('Message audience profileIds must be a string array');
  }
  const requestedIds = Array.from(
    new Set(
      ((input.requestedProfileIds ?? []) as string[])
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  );
  const hasAudienceInput = input.requestedProfileIds !== undefined;
  if (input.activityContext.channelPurpose === 'support') {
    if (requestedIds.length) {
      throw new BadRequestException(
        'Support channel audiences are managed by the support conversation',
      );
    }
    return input.supportVisibility;
  }

  const audienceSourceMessageId = input.threadParentId ?? input.replyToMessageId;
  if (audienceSourceMessageId) {
    if (requestedIds.length) {
      throw new BadRequestException('Replies inherit the referenced message audience');
    }
    const parentResponse = await input.serviceSupabase
      .from('messages')
      .select('visibility_type, visibility_user_ids')
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('id', audienceSourceMessageId)
      .is('deleted_at', null)
      .maybeSingle<{
        visibility_type: string | null;
        visibility_user_ids: string[] | null;
      }>();
    if (parentResponse.error) {
      throw new InternalServerErrorException(parentResponse.error.message);
    }
    if (!parentResponse.data) {
      throw new BadRequestException('Referenced message was not found');
    }
    if (parentResponse.data.visibility_type === 'specific-users') {
      const inheritedIds = Array.from(
        new Set(parentResponse.data.visibility_user_ids ?? []),
      );
      if (!inheritedIds.length) {
        throw new BadRequestException('Referenced message has an invalid empty audience');
      }
      // Staff can review private messages they are not part of, read-only.
      if (!inheritedIds.includes(input.senderProfileId)) {
        throw new ForbiddenException(
          'Only the people in a private message can reply to it',
        );
      }
      return {
        visibility_type: 'specific-users' as const,
        visibility_user_ids: inheritedIds,
      };
    }
    return { visibility_type: 'all' as const };
  }

  if (!requestedIds.length) {
    if (hasAudienceInput) {
      throw new BadRequestException('Message audience cannot be empty');
    }
    return { visibility_type: 'all' as const };
  }
  if (requestedIds.length > 100) {
    throw new BadRequestException('A message audience can contain at most 100 people');
  }
  if (input.activityContext.channelRouteKind === 'dm') {
    throw new BadRequestException('Direct message audiences cannot be changed');
  }
  const audienceEnabled = await evaluateApiBooleanFlag({
    flagKey: apiFeatureFlagKeys.enableChannelCommunications,
    distinctId: input.senderProfileId,
  });
  if (!audienceEnabled) {
    throw new ForbiddenException('Channel message audiences are not available');
  }

  const memberResponse = await input.serviceSupabase
    .from('channel_members')
    .select('profile_id')
    .eq('org_id', input.orgId)
    .eq('channel_id', input.channelId)
    .in('profile_id', requestedIds)
    .is('deleted_at', null)
    .returns<Array<{ profile_id: string }>>();
  if (memberResponse.error) {
    throw new InternalServerErrorException(memberResponse.error.message);
  }
  const activeMemberIds = new Set(
    (memberResponse.data ?? []).map((member) => member.profile_id),
  );
  const invalidIds = requestedIds.filter((id) => !activeMemberIds.has(id));
  if (invalidIds.length) {
    throw new BadRequestException('Every audience member must belong to this channel');
  }

  return {
    visibility_type: 'specific-users' as const,
    visibility_user_ids: await enforceMessageAudiencePolicy({
      serviceSupabase: input.serviceSupabase,
      orgId: input.orgId,
      channelId: input.channelId,
      senderProfileId: input.senderProfileId,
      requestedProfileIds: requestedIds,
    }),
  };
}

/**
 * Staff review of restricted messages ships with channel audiences, so it uses
 * the same rollout flag. The database grants the matching read-only access.
 */
/** Largest thread page a client may request. */
export const MAX_THREAD_PAGE_SIZE = 100;

/** `undefined` means "no paging" (return the whole thread); otherwise 1…MAX. */
export function normalizeThreadPageSize(limit?: number): number | undefined {
  if (limit === undefined || !Number.isFinite(limit)) return undefined;
  return Math.min(MAX_THREAD_PAGE_SIZE, Math.max(1, Math.floor(limit)));
}

/** Most replies a thread preview may embed per thread. */
export const MAX_THREAD_PREVIEW_SIZE = 5;
/** Extra replies fetched per thread so audience filtering still fills a preview. */
const THREAD_PREVIEW_OVERFETCH = 3;
/** Matches the cap inside get_message_thread_previews. */
const MAX_THREAD_PREVIEW_FETCH = 10;
/** Most messages one by-ids request may return. */
export const MAX_MESSAGES_BY_IDS = 50;

export function normalizeThreadPreviewSize(size?: number): number | undefined {
  if (size === undefined || !Number.isFinite(size) || size < 1) return undefined;
  return Math.min(MAX_THREAD_PREVIEW_SIZE, Math.floor(size));
}

type ThreadPreviewRow = RawMessageRow & { thread_id?: string | null };

/**
 * Groups preview replies under their parent message, newest `previewSize`
 * per parent, oldest first. A reply names its parent through
 * thread_parent_id, or only through its thread (older rows).
 */
export function groupThreadPreviewRows(input: {
  rows: ThreadPreviewRow[];
  parentIds: string[];
  threadsByParent: Map<string, ThreadVM>;
  previewSize: number;
}): Map<string, ThreadPreviewRow[]> {
  const result = new Map<string, ThreadPreviewRow[]>();
  if (!input.previewSize || !input.rows.length) return result;

  const parentIds = new Set(input.parentIds);
  const parentByThreadId = new Map<string, string>();
  for (const [parentId, thread] of input.threadsByParent) {
    parentByThreadId.set(thread.ids.id, parentId);
  }

  const seen = new Set<string>();
  for (const row of input.rows) {
    if (seen.has(row.id) || parentIds.has(row.id)) continue;
    const parentId =
      row.thread_parent_id && parentIds.has(row.thread_parent_id)
        ? row.thread_parent_id
        : row.thread_id
          ? parentByThreadId.get(row.thread_id)
          : undefined;
    if (!parentId) continue;
    seen.add(row.id);
    const list = result.get(parentId) ?? [];
    list.push(row);
    result.set(parentId, list);
  }

  for (const [parentId, list] of result) {
    const newestFirst = [...list].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
    result.set(parentId, newestFirst.slice(0, input.previewSize).reverse());
  }
  return result;
}

/**
 * The audience filter, except in support channels: there the database already let through
 * only the requester and those who answer support now (ADR-028 §9), so the staff list
 * saved when a message was sent mustn't hide it from staff who joined since.
 */
/** The rows the person may read; also used for a channel's files. */
export async function visibleMessageRows<T extends RawMessageRow>(
  rows: T[],
  profileId: string,
  options: { includeRestricted?: boolean } = {},
): Promise<T[]> {
  const candidates = channelsOfHiddenRows(rows, profileId, options);
  if (!candidates.length) return filterVisibleMessageRows(rows, profileId, options);
  const { data, error } = await createSupabaseServiceClient()
    .from('channels')
    .select('id')
    .in('id', candidates)
    .eq('purpose', 'support')
    .returns<Array<{ id: string }>>();
  if (error) throw new InternalServerErrorException(error.message);
  return filterVisibleMessageRows(rows, profileId, {
    ...options,
    trustedChannelIds: new Set((data ?? []).map((row) => row.id)),
  });
}

export async function canReviewRestrictedMessages(input: {
  orgId: string;
  profileId: string;
}): Promise<boolean> {
  if (!input.profileId) return false;
  const enabled = await evaluateApiBooleanFlag({
    flagKey: apiFeatureFlagKeys.enableChannelCommunications,
    distinctId: input.profileId,
  });
  if (!enabled) return false;
  return isMessageAudienceReviewer({
    serviceSupabase: createSupabaseServiceClient(),
    orgId: input.orgId,
    profileId: input.profileId,
  });
}

async function ensureChannelMembershipForMessageWrite(input: {
  serviceSupabase: ReturnType<typeof createSupabaseServiceClient>;
  shouldEnsureMembership: boolean;
  orgId: string;
  channelId: string;
  profileId: string;
  now: string;
}) {
  if (!input.shouldEnsureMembership) {
    return;
  }

  const upsertResponse = await input.serviceSupabase.from('channel_members').upsert(
    {
      org_id: input.orgId,
      channel_id: input.channelId,
      profile_id: input.profileId,
      joined_at: input.now,
      created_at: input.now,
      created_by: input.profileId,
      updated_at: input.now,
      updated_by: input.profileId,
      deleted_at: null,
      deleted_by: null,
    },
    { onConflict: 'org_id,channel_id,profile_id', ignoreDuplicates: false },
  );

  if (upsertResponse.error) {
    throw new Error(upsertResponse.error.message);
  }
}

/**
 * Whether the sender may post here, and whether posting adds them to the channel. Staff
 * post in a class without joining it.
 */
export async function resolveChannelWriteAccessForMessage(input: {
  serviceSupabase: ReturnType<typeof createSupabaseServiceClient>;
  activityContext: ActivityChannelContext;
  orgId: string;
  channelId: string;
  authUserId: string;
  profileId: string;
  isReply: boolean;
}): Promise<{ shouldEnsureMembership: boolean }> {
  const access = await assertConversationAccess(
    {
      supabase: input.serviceSupabase,
      orgId: input.orgId,
      channelId: input.channelId,
      authUserId: input.authUserId,
      profileId: input.profileId,
    },
    input.isReply ? 'reply' : 'post',
  );
  const isClassroom =
    input.activityContext.channelRouteKind === 'space' ||
    input.activityContext.channelPurpose === 'learning-space';
  return { shouldEnsureMembership: !access.isMember && !isClassroom };
}

/** Students may send files only when the organization allows it (Settings → Messaging). */
export async function assertMayAttachFiles(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  orgId: string,
  senderKind: string | null | undefined,
) {
  if (senderKind !== 'child') return;
  const { messaging } = await loadOrgMemberPolicies(supabase, orgId);
  if (!messaging.studentAttachments) {
    throw new ForbiddenException('Students can’t send files in this organization.');
  }
}

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  private async loadPayloads(
    accessToken: string,
    rows: Array<{ id: string; type: string }>,
  ): Promise<Map<string, Record<string, unknown>>> {
    const supabase = createSupabaseSessionClient(accessToken);
    const byType = new Map<string, string[]>();
    for (const row of rows) {
      const bucket = byType.get(row.type) ?? [];
      bucket.push(row.id);
      byType.set(row.type, bucket);
    }

    const payloadMap = new Map<string, Record<string, unknown>>();
    await Promise.all(
      Array.from(byType.entries()).map(async ([type, ids]) => {
        const table = TYPE_TABLE[type];
        if (!table) return;
        const { data, error } = await supabase
          .from(table)
          .select('message_id, payload')
          .in('message_id', ids)
          .is('deleted_at', null);
        if (error) throw error;
        for (const row of (data ?? []) as Array<{
          message_id: string;
          payload: Record<string, unknown>;
        }>) {
          payloadMap.set(row.message_id, row.payload);
        }
      }),
    );

    return payloadMap;
  }

  private async loadReactions(
    accessToken: string,
    messageIds: string[],
    currentAccountId: string,
  ): Promise<Map<string, ReactionVM[]>> {
    if (!messageIds.length) return new Map();
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('message_reactions')
      .select('message_id, emoji, account_id')
      .in('message_id', messageIds)
      .is('deleted_at', null);
    if (error) throw error;

    const grouped = new Map<string, Array<{ emoji: string; account_id: string }>>();
    for (const row of (data ?? []) as Array<{
      message_id: string;
      emoji: string;
      account_id: string;
    }>) {
      const bucket = grouped.get(row.message_id) ?? [];
      bucket.push({ emoji: row.emoji, account_id: row.account_id });
      grouped.set(row.message_id, bucket);
    }

    const result = new Map<string, ReactionVM[]>();
    for (const [messageId, rawReactions] of grouped) {
      const byEmoji = new Map<string, string[]>();
      for (const reaction of rawReactions) {
        const accounts = byEmoji.get(reaction.emoji) ?? [];
        accounts.push(reaction.account_id);
        byEmoji.set(reaction.emoji, accounts);
      }
      result.set(
        messageId,
        Array.from(byEmoji.entries()).map(([emoji, accountIds]) => ({
          emoji,
          count: accountIds.length,
          reactedByMe: currentAccountId ? accountIds.includes(currentAccountId) : false,
          sampleUserIds: accountIds.slice(0, 5),
        })),
      );
    }

    return result;
  }

  private async loadThreads(
    accessToken: string,
    parentMessageIds: string[],
    currentAccountId?: string,
  ): Promise<Map<string, ThreadVM>> {
    if (!parentMessageIds.length) return new Map();
    const supabase = createSupabaseSessionClient(accessToken);

    const { data: threadRows, error: threadError } = await supabase
      .from('threads')
      .select(
        'id, org_id, channel_id, parent_message_id, snippet, author_id, author_name, message_count, last_reply_at, created_at',
      )
      .in('parent_message_id', parentMessageIds);
    if (threadError || !threadRows?.length) {
      return new Map();
    }

    const typedThreadRows = threadRows as RawThreadRow[];
    const threadIds = typedThreadRows.map((thread) => thread.id);
    const [
      { data: participantRows, error: participantError },
      { data: readStateRows, error: readStateError },
    ] = await Promise.all([
      supabase
        .from('thread_participants')
        .select(
          'thread_id, profile:profiles!profile_id(id, display_name, first_name, last_name, avatar_url, avatar_seed, kind, timezone, ui_theme_key)',
        )
        .in('thread_id', threadIds)
        .is('deleted_at', null),
      currentAccountId
        ? supabase
            .from('channel_read_state')
            .select(
              'thread_id, channel_id, last_read_message_id, last_read_at, unread_count',
            )
            .eq('account_id', currentAccountId)
            .in('thread_id', threadIds)
            .is('deleted_at', null)
        : Promise.resolve({ data: [] as RawReadStateByThreadRow[], error: null }),
    ]);
    if (participantError) throw participantError;
    if (readStateError) throw readStateError;

    const participantsByThread = new Map<string, RawSenderProfile[]>();
    for (const participant of (participantRows ??
      []) as unknown as RawThreadParticipantRow[]) {
      if (!participant.profile) continue;
      const list = participantsByThread.get(participant.thread_id) ?? [];
      list.push(participant.profile);
      participantsByThread.set(participant.thread_id, list);
    }

    const readStateByThread = new Map(
      ((readStateRows ?? []) as RawReadStateByThreadRow[]).map((row) => [
        row.thread_id,
        {
          threadId: row.thread_id,
          channelId: row.channel_id ?? undefined,
          lastReadMessageId: row.last_read_message_id ?? undefined,
          lastReadAt: row.last_read_at ?? undefined,
          unreadCount: row.unread_count ?? undefined,
        },
      ]),
    );

    const result = new Map<string, ThreadVM>();
    for (const thread of typedThreadRows) {
      result.set(thread.parent_message_id, {
        ids: { id: thread.id, orgId: thread.org_id },
        parent: {
          messageId: thread.parent_message_id,
          snippet: thread.snippet ?? undefined,
          authorId: thread.author_id ?? undefined,
          authorName: thread.author_name ?? undefined,
        },
        stats: {
          messageCount: thread.message_count ?? 0,
          lastReplyAt: thread.last_reply_at ?? thread.created_at,
        },
        participants: (participantsByThread.get(thread.id) ?? []).map((profile) =>
          buildSenderProfile(profile, thread.org_id),
        ),
        readState:
          readStateByThread.get(thread.id) ??
          ({
            threadId: thread.id,
            channelId: thread.channel_id,
          } as ThreadVM['readState']),
      });
    }

    return result;
  }

  async resolveWritableProfile(input: {
    authUserId: string;
    accessToken: string;
    orgId: string;
    senderProfileId: string;
  }) {
    return resolveActingProfile({
      supabase: createSupabaseServiceClient(),
      authUserId: input.authUserId,
      orgId: input.orgId,
      profileId: input.senderProfileId,
    });
  }

  private async resolveReplyReference(input: {
    serviceSupabase: ReturnType<typeof createSupabaseServiceClient>;
    orgId: string;
    channelId: string;
    replyToMessageId: string;
    currentProfileId: string;
  }): Promise<{
    messageId: string;
    senderId: string;
    senderName: string;
    snippet: string;
    type: string;
  } | null> {
    const messageResponse = await input.serviceSupabase
      .from('messages')
      .select(
        'id, sender_profile_id, type, deleted_at, visibility_type, visibility_user_ids',
      )
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .eq('id', input.replyToMessageId)
      .maybeSingle<{
        id: string;
        sender_profile_id: string;
        type: string;
        deleted_at: string | null;
        visibility_type: string | null;
        visibility_user_ids: string[] | null;
      }>();
    if (messageResponse.error) {
      throw new InternalServerErrorException(messageResponse.error.message);
    }
    const target = messageResponse.data;
    // A missing/deleted reply target degrades gracefully to "no reference"
    // rather than failing the whole send. A target the caller isn't in the
    // visibility audience for (e.g. another user's hidden support message)
    // degrades the same way instead of leaking its contents into the reply.
    if (!target || target.deleted_at) return null;
    if (
      target.visibility_type === 'specific-users' &&
      !(target.visibility_user_ids ?? []).includes(input.currentProfileId)
    ) {
      return null;
    }

    const [payloadResponse, profileResponse] = await Promise.all([
      input.serviceSupabase
        .from('message_text')
        .select('payload')
        .eq('message_id', target.id)
        .maybeSingle<{ payload: Record<string, unknown> | null }>(),
      input.serviceSupabase
        .from('profiles')
        .select('display_name, first_name, last_name')
        .eq('id', target.sender_profile_id)
        .is('deleted_at', null)
        .maybeSingle<{
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }>(),
    ]);
    if (payloadResponse.error) {
      throw new InternalServerErrorException(payloadResponse.error.message);
    }
    if (profileResponse.error) {
      throw new InternalServerErrorException(profileResponse.error.message);
    }

    const snippet =
      typeof payloadResponse.data?.payload?.text === 'string'
        ? payloadResponse.data.payload.text
        : target.type;
    const senderName =
      profileResponse.data?.display_name?.trim() ||
      [profileResponse.data?.first_name, profileResponse.data?.last_name]
        .filter(Boolean)
        .join(' ')
        .trim() ||
      'Unknown';

    return {
      messageId: target.id,
      senderId: target.sender_profile_id,
      senderName,
      snippet: snippet.slice(0, 140),
      type: target.type,
    };
  }

  private async findExistingMessageByClientId(input: {
    serviceSupabase: ReturnType<typeof createSupabaseServiceClient>;
    orgId: string;
    channelId: string;
    clientMessageId: string;
  }): Promise<{ id: string } | null> {
    const { data, error } = await input.serviceSupabase
      .from('messages')
      .select('id')
      .eq('id', input.clientMessageId)
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .maybeSingle<{ id: string }>();
    if (error) throw new InternalServerErrorException(error.message);
    return data ?? null;
  }

  private async resolveThreadContext(input: {
    accessToken: string;
    orgId: string;
    channelId: string;
    currentProfile: ActingProfile;
    requestedThreadId?: string | null;
    threadParentId?: string | null;
    now: string;
  }): Promise<{ threadId: string | null; threadCreated: boolean }> {
    const sessionSupabase = createSupabaseSessionClient(input.accessToken);
    const serviceSupabase = createSupabaseServiceClient();
    let threadId: string | null = null;
    let threadCreated = false;

    if (!input.threadParentId) {
      return { threadId: input.requestedThreadId ?? null, threadCreated };
    }

    const parentResponse = await sessionSupabase
      .from('messages')
      .select('id, org_id, channel_id, sender_profile_id, thread_id, type')
      .eq('id', input.threadParentId)
      .maybeSingle<{
        id: string;
        org_id: string;
        channel_id: string;
        sender_profile_id: string;
        thread_id?: string | null;
        type: string;
      }>();
    if (parentResponse.error) {
      throw new InternalServerErrorException(parentResponse.error.message);
    }
    const parentMessage = parentResponse.data;
    if (
      !parentMessage ||
      parentMessage.org_id !== input.orgId ||
      parentMessage.channel_id !== input.channelId
    ) {
      throw new NotFoundException('Parent message not found');
    }

    if (parentMessage.thread_id) {
      threadId = parentMessage.thread_id;
    }

    if (!threadId && input.requestedThreadId) {
      const requestedThreadResponse = await serviceSupabase
        .from('threads')
        .select('id, org_id, channel_id, parent_message_id')
        .eq('id', input.requestedThreadId)
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .eq('parent_message_id', parentMessage.id)
        .is('deleted_at', null)
        .maybeSingle<{
          id: string;
          org_id: string;
          channel_id: string;
          parent_message_id: string;
        }>();
      if (requestedThreadResponse.error) {
        throw new InternalServerErrorException(requestedThreadResponse.error.message);
      }
      threadId = requestedThreadResponse.data?.id ?? null;
    }

    if (!threadId) {
      const parentPayloadResponse = await sessionSupabase
        .from('message_text')
        .select('payload')
        .eq('message_id', parentMessage.id)
        .maybeSingle<{ payload: Record<string, unknown> | null }>();
      if (parentPayloadResponse.error) {
        throw new InternalServerErrorException(parentPayloadResponse.error.message);
      }
      const parentProfileResponse = await sessionSupabase
        .from('profiles')
        .select('display_name, first_name, last_name')
        .eq('id', parentMessage.sender_profile_id)
        .is('deleted_at', null)
        .maybeSingle<{
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }>();
      if (parentProfileResponse.error) {
        throw new InternalServerErrorException(parentProfileResponse.error.message);
      }

      const snippet =
        typeof parentPayloadResponse.data?.payload?.text === 'string'
          ? parentPayloadResponse.data.payload.text
          : parentMessage.type;
      const authorName =
        parentProfileResponse.data?.display_name?.trim() ||
        [parentProfileResponse.data?.first_name, parentProfileResponse.data?.last_name]
          .filter(Boolean)
          .join(' ')
          .trim() ||
        null;

      const threadInsert = await serviceSupabase
        .from('threads')
        .insert({
          org_id: input.orgId,
          channel_id: input.channelId,
          parent_message_id: parentMessage.id,
          snippet: snippet?.slice(0, 140) ?? null,
          author_id: parentMessage.sender_profile_id,
          author_name: authorName,
          message_count: 1,
          last_reply_at: input.now,
          created_at: input.now,
          created_by: input.currentProfile.id,
          updated_at: input.now,
          updated_by: input.currentProfile.id,
        })
        .select('id')
        .single<{ id: string }>();
      if (threadInsert.error || !threadInsert.data) {
        throw new InternalServerErrorException(
          threadInsert.error?.message ?? 'Unable to create thread',
        );
      }

      threadId = threadInsert.data.id;
      threadCreated = true;

      const updateParent = await serviceSupabase
        .from('messages')
        .update({
          thread_id: threadId,
          updated_at: input.now,
          updated_by: input.currentProfile.id,
        })
        .eq('id', parentMessage.id);
      if (updateParent.error) {
        throw new InternalServerErrorException(updateParent.error.message);
      }
    }

    if (threadId) {
      const participantRows = Array.from(
        new Set([parentMessage.sender_profile_id, input.currentProfile.id]),
      ).map((profileId) => ({
        org_id: input.orgId,
        thread_id: threadId as string,
        profile_id: profileId,
        created_at: input.now,
        created_by: input.currentProfile.id,
        updated_at: input.now,
        updated_by: input.currentProfile.id,
      }));

      const participantInsert = await serviceSupabase
        .from('thread_participants')
        .upsert(participantRows, { onConflict: 'org_id,thread_id,profile_id' });
      if (participantInsert.error) {
        throw new InternalServerErrorException(participantInsert.error.message);
      }
    }

    return { threadId, threadCreated };
  }

  private async bumpThreadReplyCount(input: {
    accessToken: string;
    threadId: string | null;
    threadCreated: boolean;
    now: string;
    currentProfileId: string;
  }) {
    if (!input.threadId || input.threadCreated) {
      return;
    }

    const serviceSupabase = createSupabaseServiceClient();
    const threadRow = await serviceSupabase
      .from('threads')
      .select('id, message_count')
      .eq('id', input.threadId)
      .maybeSingle<{ id: string; message_count: number | null }>();
    if (threadRow.error) {
      throw new InternalServerErrorException(threadRow.error.message);
    }
    if (!threadRow.data) {
      return;
    }

    const updateThread = await serviceSupabase
      .from('threads')
      .update({
        message_count: (threadRow.data.message_count ?? 0) + 1,
        last_reply_at: input.now,
        updated_at: input.now,
        updated_by: input.currentProfileId,
      })
      .eq('id', input.threadId);
    if (updateThread.error) {
      throw new InternalServerErrorException(updateThread.error.message);
    }
  }

  async getChannelMessages(input: {
    accessToken: string;
    orgId: string;
    channelId: string;
    profileId: string;
    accountId: string;
    limit?: number;
    before?: string;
    /** Newest replies to embed per thread (`ThreadVM.previewReplies`); 0 or absent embeds none. */
    threadPreview?: number;
  }): Promise<MessageVM[]> {
    const supabase = createSupabaseSessionClient(input.accessToken);
    let query = supabase
      .from('messages')
      .select(BASE_MESSAGE_SELECT)
      .eq('org_id', input.orgId)
      .eq('channel_id', input.channelId)
      .is('deleted_at', null)
      .is('thread_parent_id', null)
      .order('created_at', { ascending: false })
      .limit(input.limit ?? 40);

    if (input.before) {
      query = query.lt('created_at', input.before);
    }

    // The reviewer check does not depend on the rows, so it runs alongside.
    const [{ data, error }, includeRestricted] = await Promise.all([
      query,
      canReviewRestrictedMessages(input),
    ]);
    if (error) throw new InternalServerErrorException(error.message);
    const typedRows = await visibleMessageRows(
      (data ?? []) as unknown as RawMessageRow[],
      input.profileId,
      { includeRestricted },
    );
    if (!typedRows.length) return [];

    return this.hydrateMessageRows({
      accessToken: input.accessToken,
      orgId: input.orgId,
      channelId: input.channelId,
      profileId: input.profileId,
      accountId: input.accountId,
      includeRestricted,
      rows: [...typedRows].reverse(),
      threadPreview: input.threadPreview,
    });
  }

  /**
   * Fetches specific messages by id (not paginated by channel), still
   * visibility-filtered, in the order the ids were given. Used by pinning and
   * search, and by clients refreshing just the messages a realtime event
   * touched (scoped to one channel, optionally with thread previews).
   */
  async getMessagesByIds(input: {
    accessToken: string;
    orgId: string;
    messageIds: string[];
    profileId: string;
    accountId: string;
    channelId?: string;
    threadPreview?: number;
  }): Promise<MessageVM[]> {
    const messageIds = Array.from(new Set(input.messageIds.filter(Boolean))).slice(
      0,
      MAX_MESSAGES_BY_IDS,
    );
    if (!messageIds.length) return [];
    const supabase = createSupabaseSessionClient(input.accessToken);
    let query = supabase
      .from('messages')
      .select(BASE_MESSAGE_SELECT)
      .eq('org_id', input.orgId)
      .in('id', messageIds)
      .is('deleted_at', null);
    if (input.channelId) {
      query = query.eq('channel_id', input.channelId);
    }
    const [{ data, error }, includeRestricted] = await Promise.all([
      query,
      canReviewRestrictedMessages(input),
    ]);
    if (error) throw new InternalServerErrorException(error.message);

    const typedRows = await visibleMessageRows(
      (data ?? []) as unknown as RawMessageRow[],
      input.profileId,
      { includeRestricted },
    );
    if (!typedRows.length) return [];

    const rowsById = new Map(typedRows.map((row) => [row.id, row]));
    return this.hydrateMessageRows({
      accessToken: input.accessToken,
      orgId: input.orgId,
      channelId: input.channelId,
      profileId: input.profileId,
      accountId: input.accountId,
      includeRestricted,
      rows: messageIds
        .map((id) => rowsById.get(id))
        .filter((row): row is RawMessageRow => Boolean(row)),
      threadPreview: input.channelId ? input.threadPreview : undefined,
    });
  }

  /**
   * Turns visible message rows into view models, keeping their order.
   *
   * Every lookup is batched across the whole page: thread metadata and thread
   * previews load together, then payloads and reactions load once for the
   * parents and their preview replies combined. A page therefore costs the same
   * handful of queries however many threads it shows, instead of one extra
   * request per thread.
   */
  private async hydrateMessageRows(input: {
    accessToken: string;
    orgId: string;
    channelId?: string;
    profileId: string;
    accountId: string;
    includeRestricted: boolean;
    rows: RawMessageRow[];
    threadPreview?: number;
  }): Promise<MessageVM[]> {
    const parentIds = input.rows.map((row) => row.id);
    const previewSize = normalizeThreadPreviewSize(input.threadPreview);

    const [threadsMap, previewRows] = await Promise.all([
      this.loadThreads(input.accessToken, parentIds, input.accountId),
      previewSize && input.channelId
        ? this.loadThreadPreviewRows({
            accessToken: input.accessToken,
            orgId: input.orgId,
            channelId: input.channelId,
            parentIds,
            previewSize,
            profileId: input.profileId,
            includeRestricted: input.includeRestricted,
          })
        : Promise.resolve([] as ThreadPreviewRow[]),
    ]);

    const previewsByParent = groupThreadPreviewRows({
      rows: previewRows,
      parentIds,
      threadsByParent: threadsMap,
      previewSize: previewSize ?? 0,
    });
    const previewReplyRows = Array.from(previewsByParent.values()).flat();

    const allRows = [...input.rows, ...previewReplyRows];
    const allIds = allRows.map((row) => row.id);
    const [payloadMap, reactionMap] = await Promise.all([
      this.loadPayloads(input.accessToken, allRows),
      this.loadReactions(input.accessToken, allIds, input.accountId),
    ]);

    const toVM = (row: RawMessageRow, thread?: ThreadVM) =>
      mapRowToMessageVM(
        row,
        payloadMap.get(row.id) ?? null,
        reactionMap.get(row.id) ?? [],
        thread,
      );

    const messages = input.rows.map((row) => {
      const thread = threadsMap.get(row.id);
      if (!thread || !previewSize) return toVM(row, thread);
      const previewReplies = (previewsByParent.get(row.id) ?? []).map((reply) =>
        toVM(reply),
      );
      return toVM(row, { ...thread, previewReplies });
    });
    return withAcknowledgements(createSupabaseServiceClient(), messages, input.profileId);
  }

  /** Newest replies for each parent, visibility-filtered, in one RPC round trip. */
  private async loadThreadPreviewRows(input: {
    accessToken: string;
    orgId: string;
    channelId: string;
    parentIds: string[];
    previewSize: number;
    profileId: string;
    includeRestricted: boolean;
  }): Promise<ThreadPreviewRow[]> {
    if (!input.parentIds.length) return [];
    const supabase = createSupabaseSessionClient(input.accessToken);
    const { data, error } = await supabase
      .rpc('get_message_thread_previews', {
        p_org_id: input.orgId,
        p_channel_id: input.channelId,
        p_parent_message_ids: input.parentIds,
        // Over-fetch so replies hidden by the audience filter below still
        // leave a full preview.
        p_per_parent: Math.min(
          MAX_THREAD_PREVIEW_FETCH,
          input.previewSize + THREAD_PREVIEW_OVERFETCH,
        ),
      })
      .select(THREAD_PREVIEW_SELECT);
    if (error) throw new InternalServerErrorException(error.message);
    return visibleMessageRows(
      (data ?? []) as unknown as ThreadPreviewRow[],
      input.profileId,
      { includeRestricted: input.includeRestricted },
    );
  }

  /**
   * Thread replies, oldest first. Without `limit` every reply is returned
   * (original behaviour). With `limit` it returns the newest `limit` replies
   * older than `before` (an ISO `created_at` cursor), still oldest first, so
   * clients can page backwards through long threads.
   */
  async getThreadMessages(input: {
    accessToken: string;
    orgId: string;
    channelId: string;
    threadId: string;
    parentMessageId: string;
    profileId: string;
    accountId: string;
    limit?: number;
    before?: string;
  }): Promise<MessageVM[]> {
    const supabase = createSupabaseSessionClient(input.accessToken);
    const pageSize = normalizeThreadPageSize(input.limit);

    const fetchReplies = async (
      column: 'thread_id' | 'thread_parent_id',
      value: string,
    ) => {
      let query = supabase
        .from('messages')
        .select(BASE_MESSAGE_SELECT)
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .eq(column, value)
        .neq('id', input.parentMessageId)
        .is('deleted_at', null);
      if (input.before) {
        query = query.lt('created_at', input.before);
      }
      if (!pageSize) {
        return query.order('created_at', { ascending: true });
      }
      // Newest page first from the database, flipped back to oldest-first below.
      const result = await query
        .order('created_at', { ascending: false })
        .limit(pageSize);
      return { ...result, data: result.data ? [...result.data].reverse() : result.data };
    };

    let { data: rows, error } = await fetchReplies('thread_id', input.threadId);

    if (!error && (!rows || rows.length === 0)) {
      ({ data: rows, error } = await fetchReplies(
        'thread_parent_id',
        input.parentMessageId,
      ));
    }

    if (error) throw new InternalServerErrorException(error.message);
    const typedRows = await visibleMessageRows(
      (rows ?? []) as unknown as RawMessageRow[],
      input.profileId,
      { includeRestricted: await canReviewRestrictedMessages(input) },
    );
    if (!typedRows.length) return [];

    const messageIds = typedRows.map((row) => row.id);
    const [payloadMap, reactionMap] = await Promise.all([
      this.loadPayloads(input.accessToken, typedRows),
      this.loadReactions(input.accessToken, messageIds, input.accountId),
    ]);

    return typedRows.map((row) =>
      mapRowToMessageVM(
        row,
        payloadMap.get(row.id) ?? null,
        reactionMap.get(row.id) ?? [],
      ),
    );
  }

  /**
   * `supportCategory` is for the app itself, when it asks support something for the sender
   * (ADR-043 §4): the request starts in that category, or joins the one still open there.
   */
  async sendTextMessage(
    authUserId: string,
    accessToken: string,
    input: MessageSendTextInput,
    supportCategory: 'tutor_pay' | 'billing' | null = null,
  ) {
    try {
      const content = input.content.trim();
      if (!content) throw new BadRequestException('Message text is required');

      const actor = await this.resolveWritableProfile({
        authUserId,
        accessToken,
        orgId: input.orgId,
        senderProfileId: input.senderProfileId,
      });
      const serviceSupabase = createSupabaseServiceClient();

      if (input.clientMessageId) {
        const existing = await this.findExistingMessageByClientId({
          serviceSupabase,
          orgId: input.orgId,
          channelId: input.channelId,
          clientMessageId: input.clientMessageId,
        });
        if (existing) {
          return { id: existing.id };
        }
      }

      let sanitizedMentions: MessageMentionVM[] = [];
      if (input.mentions?.length) {
        const channelMembersResponse = await serviceSupabase
          .from('channel_members')
          .select('profile_id')
          .eq('org_id', input.orgId)
          .eq('channel_id', input.channelId)
          .is('deleted_at', null)
          .returns<Array<{ profile_id: string }>>();

        if (channelMembersResponse.error) {
          throw new InternalServerErrorException(channelMembersResponse.error.message);
        }

        sanitizedMentions = sanitizeMentions(
          content,
          input.mentions,
          new Set((channelMembersResponse.data ?? []).map((member) => member.profile_id)),
          actor.profile.id,
        );
      }

      const replyReference = input.replyToMessageId
        ? await this.resolveReplyReference({
            serviceSupabase,
            orgId: input.orgId,
            channelId: input.channelId,
            replyToMessageId: input.replyToMessageId,
            currentProfileId: actor.profile.id,
          })
        : null;

      const now = new Date().toISOString();
      const activityContext = await resolveActivityChannelContext({
        supabase: serviceSupabase,
        orgId: input.orgId,
        channelId: input.channelId,
      });
      await assertNoticeAllowed({
        urgent: input.urgent,
        askAcknowledgement: input.askAcknowledgement,
        channelPurpose: activityContext.channelPurpose,
        isReply: Boolean(input.threadParentId || input.threadId),
        profileId: actor.profile.id,
      });
      const homeworkIntent = deriveHomeworkMessageIntent(
        content,
        activityContext,
        input.homework ?? null,
      );
      const firstUrl = homeworkIntent ? null : extractFirstUrl(content);
      const previewMetadata = firstUrl
        ? await fetchLinkPreviewMetadata(firstUrl, {
            resolveHost: resolveLinkPreviewHost,
            fetchFrom: fetchLinkPreviewFrom,
          })
        : null;
      assertConfidentialAllowed({
        confidential: input.confidential,
        channelPurpose: activityContext.channelPurpose,
        isReply: Boolean(input.threadParentId || input.threadId),
      });
      const writeAccess = await resolveChannelWriteAccessForMessage({
        serviceSupabase,
        activityContext,
        orgId: input.orgId,
        channelId: input.channelId,
        authUserId,
        profileId: actor.profile.id,
        isReply: Boolean(input.threadParentId || input.threadId),
      });
      await enforceRateLimit(serviceSupabase, actor.accountId, 'message.send');
      if (activityContext.channelPurpose === 'community') {
        await holdOrAllowCommunityPost({
          supabase: serviceSupabase,
          orgId: input.orgId,
          channelId: input.channelId,
          accountId: actor.accountId,
          profile: actor.profile,
          content,
          mentions: sanitizedMentions,
          threadParentId: input.threadParentId,
          clientMessageId: input.clientMessageId,
        });
      }
      const { threadId, threadCreated } = await this.resolveThreadContext({
        accessToken,
        orgId: input.orgId,
        channelId: input.channelId,
        currentProfile: actor.profile,
        requestedThreadId: input.threadId,
        threadParentId: input.threadParentId,
        now,
      });

      const isSupportChannel = activityContext.channelPurpose === 'support';
      const isSupportThreadReply = Boolean(input.threadParentId);
      const staffSender =
        isSupportChannel &&
        (await canAnswerSupport({
          supabase: serviceSupabase,
          orgId: input.orgId,
          accountId: actor.accountId,
          threadParentId: input.threadParentId,
        }));
      const supportQuestionOwnerProfileId =
        isSupportChannel && isSupportThreadReply
          ? await resolveSupportQuestionOwnerProfileId({
              supabase: serviceSupabase,
              orgId: input.orgId,
              channelId: input.channelId,
              threadParentId: input.threadParentId ?? null,
              threadId: threadId ?? input.threadId ?? null,
            })
          : null;
      const supportPrivilegedProfileIds = isSupportChannel
        ? await listSupportReaderProfileIds(serviceSupabase, {
            ...input,
            senderProfileId: actor.profile.id,
          })
        : [];
      const supportVisibility = buildSupportVisibilityFields({
        isSupportChannel,
        isStaffSender: staffSender,
        isThreadReply: isSupportThreadReply,
        currentProfileId: actor.profile.id,
        questionOwnerProfileId: supportQuestionOwnerProfileId,
        privilegedProfileIds: supportPrivilegedProfileIds,
      });
      const messageVisibility = await resolveChannelAudienceVisibility({
        serviceSupabase,
        activityContext,
        orgId: input.orgId,
        channelId: input.channelId,
        senderProfileId: actor.profile.id,
        threadParentId: input.threadParentId,
        replyToMessageId: input.replyToMessageId,
        requestedProfileIds: input.audience?.profileIds,
        supportVisibility,
      });
      sanitizedMentions = restrictMentionsToAudience(
        sanitizedMentions,
        messageVisibility,
      );
      await ensureChannelMembershipForMessageWrite({
        serviceSupabase,
        shouldEnsureMembership: writeAccess.shouldEnsureMembership,
        orgId: input.orgId,
        channelId: input.channelId,
        profileId: actor.profile.id,
        now,
      });

      const messageInsert = await serviceSupabase
        .from('messages')
        .insert({
          ...(input.clientMessageId ? { id: input.clientMessageId } : {}),
          org_id: input.orgId,
          channel_id: input.channelId,
          sender_profile_id: actor.profile.id,
          type: homeworkIntent
            ? 'lesson-assignment'
            : previewMetadata
              ? 'link-preview'
              : 'text',
          visibility_type: messageVisibility.visibility_type,
          visibility_user_ids: messageVisibility.visibility_user_ids ?? null,
          thread_id: threadId,
          thread_parent_id: input.threadParentId ?? null,
          is_confidential: input.confidential === true,
          ...(supportCategory ? { support_category: supportCategory } : {}),
          reply_to_message_id: replyReference?.messageId ?? null,
          is_urgent: input.urgent === true,
          asks_acknowledgement: input.askAcknowledgement === true,
          created_at: now,
          created_by: actor.profile.id,
          updated_at: now,
          updated_by: actor.profile.id,
        })
        .select('id')
        .single<{ id: string }>();
      if (messageInsert.error || !messageInsert.data) {
        throw new InternalServerErrorException(
          messageInsert.error?.message ?? 'Unable to create message',
        );
      }

      const visibilityAudience = resolveVisibilityAudienceFromMessageRow({
        visibilityType:
          (messageInsert.data as { visibility_type?: string | null }).visibility_type ??
          null,
        visibilityUserIds:
          (messageInsert.data as { visibility_user_ids?: string[] | null })
            .visibility_user_ids ?? null,
      });

      const payloadInsert = await serviceSupabase
        .from(
          homeworkIntent
            ? 'message_lesson_assignment'
            : previewMetadata
              ? 'message_link_preview'
              : 'message_text',
        )
        .insert({
          message_id: messageInsert.data.id,
          org_id: input.orgId,
          payload: homeworkIntent
            ? {
                kind: homeworkIntent.kind,
                text: homeworkIntent.cleanedContent,
                title: homeworkIntent.title,
                description: homeworkIntent.description,
                dueAt: homeworkIntent.dueAt,
                subject: homeworkIntent.subject,
              }
            : previewMetadata
              ? {
                  ...(content ? { text: content } : {}),
                  ...(sanitizedMentions.length ? { mentions: sanitizedMentions } : {}),
                  ...(replyReference ? { replyTo: replyReference } : {}),
                  url: previewMetadata.url,
                  title: previewMetadata.title,
                  description: previewMetadata.description,
                  imageUrl: previewMetadata.imageUrl,
                  siteName: previewMetadata.siteName,
                  favicon: previewMetadata.favicon,
                }
              : {
                  text: content,
                  ...(sanitizedMentions.length ? { mentions: sanitizedMentions } : {}),
                  ...(replyReference ? { replyTo: replyReference } : {}),
                },
          created_at: now,
          created_by: actor.profile.id,
          updated_at: now,
          updated_by: actor.profile.id,
        });
      if (payloadInsert.error) {
        throw new InternalServerErrorException(payloadInsert.error.message);
      }

      await this.bumpThreadReplyCount({
        accessToken,
        threadId,
        threadCreated,
        now,
        currentProfileId: actor.profile.id,
      });

      return { id: messageInsert.data.id };
    } catch (error) {
      this.logger.error('sendTextMessage failed', {
        error: error instanceof Error ? error.message : String(error),
        orgId: input.orgId,
        channelId: input.channelId,
        senderProfileId: input.senderProfileId,
      });
      throw error;
    }
  }

  async editTextMessage(
    authUserId: string,
    accessToken: string,
    messageId: string,
    input: MessageEditTextInput,
  ) {
    const content = input.content.trim();
    if (!content) throw new BadRequestException('Message text is required');
    if (!input.orgId) throw new BadRequestException('orgId is required');

    const serviceSupabase = createSupabaseServiceClient();
    const { data: message, error: messageError } = await serviceSupabase
      .from('messages')
      .select(
        'id, org_id, channel_id, sender_profile_id, type, created_at, deleted_at, visibility_type, visibility_user_ids',
      )
      .eq('id', messageId)
      .maybeSingle<{
        id: string;
        org_id: string;
        channel_id: string;
        sender_profile_id: string;
        type: string;
        created_at: string;
        deleted_at: string | null;
        visibility_type: string | null;
        visibility_user_ids: string[] | null;
      }>();
    if (messageError) throw new InternalServerErrorException(messageError.message);
    if (!message || message.org_id !== input.orgId) {
      throw new NotFoundException('Message not found');
    }
    if (message.deleted_at) {
      throw new BadRequestException('Message has been deleted');
    }
    if (message.type !== 'text') {
      throw new BadRequestException('Only text messages can be edited');
    }

    const actor = await this.resolveWritableProfile({
      authUserId,
      accessToken,
      orgId: input.orgId,
      senderProfileId: message.sender_profile_id,
    });
    const access = await assertConversationAccess(
      {
        supabase: serviceSupabase,
        orgId: input.orgId,
        channelId: message.channel_id,
        authUserId,
        profileId: actor.profile.id,
      },
      'change-own',
    );
    // Deleting stays possible during a pause; rewriting would be a way around it.
    if (access.reason === 'restricted') {
      throw new ForbiddenException(CONVERSATION_REFUSAL_MESSAGES.restricted);
    }
    await assertCommunityEditAllowed({
      supabase: serviceSupabase,
      orgId: input.orgId,
      channelId: message.channel_id,
      accountId: actor.accountId,
      content,
    });

    const editWindowMs = MESSAGE_EDIT_WINDOW_MINUTES * 60 * 1000;
    if (Date.now() - new Date(message.created_at).getTime() > editWindowMs) {
      throw new ForbiddenException('The edit window for this message has passed');
    }

    let sanitizedMentions: MessageMentionVM[] = [];
    if (input.mentions?.length) {
      const channelMembersResponse = await serviceSupabase
        .from('channel_members')
        .select('profile_id')
        .eq('org_id', input.orgId)
        .eq('channel_id', message.channel_id)
        .is('deleted_at', null)
        .returns<Array<{ profile_id: string }>>();
      if (channelMembersResponse.error) {
        throw new InternalServerErrorException(channelMembersResponse.error.message);
      }
      sanitizedMentions = restrictMentionsToAudience(
        sanitizeMentions(
          content,
          input.mentions,
          new Set((channelMembersResponse.data ?? []).map((member) => member.profile_id)),
          actor.profile.id,
        ),
        message,
      );
    }

    const now = new Date().toISOString();
    const payloadUpdate = await serviceSupabase
      .from('message_text')
      .update({
        payload: {
          text: content,
          ...(sanitizedMentions.length ? { mentions: sanitizedMentions } : {}),
        },
        updated_at: now,
        updated_by: actor.profile.id,
      })
      .eq('message_id', messageId)
      .eq('org_id', input.orgId);
    if (payloadUpdate.error) {
      throw new InternalServerErrorException(payloadUpdate.error.message);
    }

    const messageUpdate = await serviceSupabase
      .from('messages')
      .update({
        is_edited: true,
        edited_at: now,
        updated_at: now,
        updated_by: actor.profile.id,
      })
      .eq('id', messageId)
      .eq('org_id', input.orgId)
      .select('id');
    if (messageUpdate.error) {
      throw new InternalServerErrorException(messageUpdate.error.message);
    }
    if (!messageUpdate.data?.length) {
      throw new InternalServerErrorException(
        'Edit saved but the edited indicator failed to update — the message row was not found on the is_edited update',
      );
    }

    return { id: messageId };
  }

  async sendFileMessage(
    authUserId: string,
    accessToken: string,
    input: MessageSendFileInput,
  ) {
    try {
      if (!input.name?.trim()) throw new BadRequestException('File name is required');
      if (!input.storagePath?.trim()) {
        throw new BadRequestException('File storage path is required');
      }

      const actor = await this.resolveWritableProfile({
        authUserId,
        accessToken,
        orgId: input.orgId,
        senderProfileId: input.senderProfileId,
      });
      const serviceSupabase = createSupabaseServiceClient();
      await assertMayAttachFiles(serviceSupabase, input.orgId, actor.profile.kind);
      if (
        !isValidMessageAssetPath({
          storagePath: input.storagePath,
          orgId: input.orgId,
          channelId: input.channelId,
          profileId: actor.profile.id,
        })
      ) {
        throw new BadRequestException('Invalid file storage path');
      }

      if (input.clientMessageId) {
        const existing = await this.findExistingMessageByClientId({
          serviceSupabase,
          orgId: input.orgId,
          channelId: input.channelId,
          clientMessageId: input.clientMessageId,
        });
        if (existing) {
          return { id: existing.id };
        }
      }

      const now = new Date().toISOString();
      const activityContext = await resolveActivityChannelContext({
        supabase: serviceSupabase,
        orgId: input.orgId,
        channelId: input.channelId,
      });
      assertConfidentialAllowed({
        confidential: input.confidential,
        channelPurpose: activityContext.channelPurpose,
        isReply: Boolean(input.threadParentId || input.threadId),
      });
      const writeAccess = await resolveChannelWriteAccessForMessage({
        serviceSupabase,
        activityContext,
        orgId: input.orgId,
        channelId: input.channelId,
        authUserId,
        profileId: actor.profile.id,
        isReply: Boolean(input.threadParentId || input.threadId),
      });
      assertFilesAllowed(activityContext.channelPurpose);
      await enforceRateLimit(serviceSupabase, actor.accountId, 'message.send');
      const { threadId, threadCreated } = await this.resolveThreadContext({
        accessToken,
        orgId: input.orgId,
        channelId: input.channelId,
        currentProfile: actor.profile,
        requestedThreadId: input.threadId,
        threadParentId: input.threadParentId,
        now,
      });
      const isSupportChannel = activityContext.channelPurpose === 'support';
      const isSupportThreadReply = Boolean(input.threadParentId);
      const staffSender =
        isSupportChannel &&
        (await canAnswerSupport({
          supabase: serviceSupabase,
          orgId: input.orgId,
          accountId: actor.accountId,
          threadParentId: input.threadParentId,
        }));
      const supportQuestionOwnerProfileId =
        isSupportChannel && isSupportThreadReply
          ? await resolveSupportQuestionOwnerProfileId({
              supabase: serviceSupabase,
              orgId: input.orgId,
              channelId: input.channelId,
              threadParentId: input.threadParentId ?? null,
              threadId: threadId ?? input.threadId ?? null,
            })
          : null;
      const supportPrivilegedProfileIds = isSupportChannel
        ? await listSupportReaderProfileIds(serviceSupabase, {
            ...input,
            senderProfileId: actor.profile.id,
          })
        : [];
      const supportVisibility = buildSupportVisibilityFields({
        isSupportChannel,
        isStaffSender: staffSender,
        isThreadReply: isSupportThreadReply,
        currentProfileId: actor.profile.id,
        questionOwnerProfileId: supportQuestionOwnerProfileId,
        privilegedProfileIds: supportPrivilegedProfileIds,
      });
      const messageVisibility = await resolveChannelAudienceVisibility({
        serviceSupabase,
        activityContext,
        orgId: input.orgId,
        channelId: input.channelId,
        senderProfileId: actor.profile.id,
        threadParentId: input.threadParentId,
        requestedProfileIds: input.audience?.profileIds,
        supportVisibility,
      });
      await ensureChannelMembershipForMessageWrite({
        serviceSupabase,
        shouldEnsureMembership: writeAccess.shouldEnsureMembership,
        orgId: input.orgId,
        channelId: input.channelId,
        profileId: actor.profile.id,
        now,
      });

      const isImageUpload = input.mimeType?.startsWith('image/') ?? false;
      const isAudioUpload = input.mimeType?.startsWith('audio/') ?? false;
      const messageType = isImageUpload
        ? 'image'
        : isAudioUpload
          ? 'audio-recording'
          : 'file';

      const messageInsert = await serviceSupabase
        .from('messages')
        .insert({
          ...(input.clientMessageId ? { id: input.clientMessageId } : {}),
          org_id: input.orgId,
          channel_id: input.channelId,
          sender_profile_id: actor.profile.id,
          type: messageType,
          visibility_type: messageVisibility.visibility_type,
          visibility_user_ids: messageVisibility.visibility_user_ids ?? null,
          thread_id: threadId,
          thread_parent_id: input.threadParentId ?? null,
          is_confidential: input.confidential === true,
          created_at: now,
          created_by: actor.profile.id,
          updated_at: now,
          updated_by: actor.profile.id,
        })
        .select('id')
        .single<{ id: string }>();
      if (messageInsert.error || !messageInsert.data) {
        throw new InternalServerErrorException(
          messageInsert.error?.message ?? 'Unable to create message',
        );
      }

      const payload = {
        url: input.storagePath,
        storagePath: input.storagePath,
        name: input.name,
        size: input.size,
        mimeType: input.mimeType,
        durationSeconds: input.durationSeconds,
        ...(input.thumbnailUrl ? { thumbnailUrl: input.thumbnailUrl } : {}),
        ...(input.content?.trim() ? { text: input.content.trim() } : {}),
      };
      const payloadTable = isImageUpload
        ? 'message_image'
        : isAudioUpload
          ? 'message_audio_recording'
          : 'message_file';
      const payloadInsert = await serviceSupabase.from(payloadTable).insert({
        message_id: messageInsert.data.id,
        org_id: input.orgId,
        payload,
        created_at: now,
        created_by: actor.profile.id,
        updated_at: now,
        updated_by: actor.profile.id,
      });
      if (payloadInsert.error) {
        throw new InternalServerErrorException(payloadInsert.error.message);
      }

      if (isImageUpload) {
        const mediaInsert = await serviceSupabase.from('channel_media').insert({
          org_id: input.orgId,
          channel_id: input.channelId,
          message_id: messageInsert.data.id,
          sender_profile_id: actor.profile.id,
          type: 'image',
          url: input.storagePath,
          name: input.name,
          created_at: now,
          created_by: actor.profile.id,
          updated_at: now,
          updated_by: actor.profile.id,
        });
        if (mediaInsert.error) {
          throw new InternalServerErrorException(mediaInsert.error.message);
        }
      } else if (!isAudioUpload) {
        const fileInsert = await serviceSupabase.from('channel_files').insert({
          org_id: input.orgId,
          channel_id: input.channelId,
          message_id: messageInsert.data.id,
          sender_profile_id: actor.profile.id,
          kind: 'file',
          url: input.storagePath,
          name: input.name,
          mime_type: input.mimeType ?? null,
          size: input.size ?? null,
          created_at: now,
          created_by: actor.profile.id,
          updated_at: now,
          updated_by: actor.profile.id,
        });
        if (fileInsert.error) {
          throw new InternalServerErrorException(fileInsert.error.message);
        }
      }

      const visibilityAudience = resolveVisibilityAudienceFromMessageRow({
        visibilityType:
          (messageInsert.data as { visibility_type?: string | null }).visibility_type ??
          null,
        visibilityUserIds:
          (messageInsert.data as { visibility_user_ids?: string[] | null })
            .visibility_user_ids ?? null,
      });

      await this.bumpThreadReplyCount({
        accessToken,
        threadId,
        threadCreated,
        now,
        currentProfileId: actor.profile.id,
      });

      return { id: messageInsert.data.id };
    } catch (error) {
      this.logger.error('sendFileMessage failed', {
        error: error instanceof Error ? error.message : String(error),
        orgId: input.orgId,
        channelId: input.channelId,
        senderProfileId: input.senderProfileId,
      });
      throw error;
    }
  }

  async sendFilesMessage(
    authUserId: string,
    accessToken: string,
    input: MessageSendFilesInput,
  ) {
    try {
      if (!input.assets.length) {
        throw new BadRequestException('At least one file is required');
      }

      const actor = await this.resolveWritableProfile({
        authUserId,
        accessToken,
        orgId: input.orgId,
        senderProfileId: input.senderProfileId,
      });
      const serviceSupabase = createSupabaseServiceClient();
      await assertMayAttachFiles(serviceSupabase, input.orgId, actor.profile.kind);
      for (const asset of input.assets) {
        if (!asset.name?.trim()) {
          throw new BadRequestException('File name is required');
        }
        if (!asset.storagePath?.trim()) {
          throw new BadRequestException('File storage path is required');
        }
        if (
          !isValidMessageAssetPath({
            storagePath: asset.storagePath,
            orgId: input.orgId,
            channelId: input.channelId,
            profileId: actor.profile.id,
          })
        ) {
          throw new BadRequestException('Invalid file storage path');
        }
      }

      if (input.clientMessageId) {
        const existing = await this.findExistingMessageByClientId({
          serviceSupabase,
          orgId: input.orgId,
          channelId: input.channelId,
          clientMessageId: input.clientMessageId,
        });
        if (existing) {
          return { id: existing.id };
        }
      }

      const now = new Date().toISOString();
      const activityContext = await resolveActivityChannelContext({
        supabase: serviceSupabase,
        orgId: input.orgId,
        channelId: input.channelId,
      });
      assertConfidentialAllowed({
        confidential: input.confidential,
        channelPurpose: activityContext.channelPurpose,
        isReply: Boolean(input.threadParentId || input.threadId),
      });
      const writeAccess = await resolveChannelWriteAccessForMessage({
        serviceSupabase,
        activityContext,
        orgId: input.orgId,
        channelId: input.channelId,
        authUserId,
        profileId: actor.profile.id,
        isReply: Boolean(input.threadParentId || input.threadId),
      });
      assertFilesAllowed(activityContext.channelPurpose);
      await enforceRateLimit(serviceSupabase, actor.accountId, 'message.send');
      const { threadId, threadCreated } = await this.resolveThreadContext({
        accessToken,
        orgId: input.orgId,
        channelId: input.channelId,
        currentProfile: actor.profile,
        requestedThreadId: input.threadId,
        threadParentId: input.threadParentId,
        now,
      });
      const isSupportChannel = activityContext.channelPurpose === 'support';
      const isSupportThreadReply = Boolean(input.threadParentId);
      const staffSender =
        isSupportChannel &&
        (await canAnswerSupport({
          supabase: serviceSupabase,
          orgId: input.orgId,
          accountId: actor.accountId,
          threadParentId: input.threadParentId,
        }));
      const supportQuestionOwnerProfileId =
        isSupportChannel && isSupportThreadReply
          ? await resolveSupportQuestionOwnerProfileId({
              supabase: serviceSupabase,
              orgId: input.orgId,
              channelId: input.channelId,
              threadParentId: input.threadParentId ?? null,
              threadId: threadId ?? input.threadId ?? null,
            })
          : null;
      const supportPrivilegedProfileIds = isSupportChannel
        ? await listSupportReaderProfileIds(serviceSupabase, {
            ...input,
            senderProfileId: actor.profile.id,
          })
        : [];
      const supportVisibility = buildSupportVisibilityFields({
        isSupportChannel,
        isStaffSender: staffSender,
        isThreadReply: isSupportThreadReply,
        currentProfileId: actor.profile.id,
        questionOwnerProfileId: supportQuestionOwnerProfileId,
        privilegedProfileIds: supportPrivilegedProfileIds,
      });
      const messageVisibility = await resolveChannelAudienceVisibility({
        serviceSupabase,
        activityContext,
        orgId: input.orgId,
        channelId: input.channelId,
        senderProfileId: actor.profile.id,
        threadParentId: input.threadParentId,
        requestedProfileIds: input.audience?.profileIds,
        supportVisibility,
      });
      await ensureChannelMembershipForMessageWrite({
        serviceSupabase,
        shouldEnsureMembership: writeAccess.shouldEnsureMembership,
        orgId: input.orgId,
        channelId: input.channelId,
        profileId: actor.profile.id,
        now,
      });

      const allImages = input.assets.every((asset) =>
        asset.mimeType?.startsWith('image/'),
      );
      const anyImages = input.assets.some((asset) =>
        asset.mimeType?.startsWith('image/'),
      );
      const anyAudio = input.assets.some((asset) => asset.mimeType?.startsWith('audio/'));
      if (anyAudio) {
        throw new BadRequestException('Audio recordings must be sent individually');
      }
      if (anyImages && !allImages) {
        throw new BadRequestException(
          'Mixed file and image uploads must be sent separately',
        );
      }
      const messageType = allImages ? 'image' : 'file';
      const messageInsert = await serviceSupabase
        .from('messages')
        .insert({
          ...(input.clientMessageId ? { id: input.clientMessageId } : {}),
          org_id: input.orgId,
          channel_id: input.channelId,
          sender_profile_id: actor.profile.id,
          type: messageType,
          visibility_type: messageVisibility.visibility_type,
          visibility_user_ids: messageVisibility.visibility_user_ids ?? null,
          thread_id: threadId,
          thread_parent_id: input.threadParentId ?? null,
          is_confidential: input.confidential === true,
          created_at: now,
          created_by: actor.profile.id,
          updated_at: now,
          updated_by: actor.profile.id,
        })
        .select('id')
        .single<{ id: string }>();
      if (messageInsert.error || !messageInsert.data) {
        throw new InternalServerErrorException(
          messageInsert.error?.message ?? 'Unable to create message',
        );
      }

      const attachments = input.assets.map((asset) => ({
        url: asset.storagePath,
        storagePath: asset.storagePath,
        name: asset.name,
        size: asset.size,
        mimeType: asset.mimeType,
        ...(asset.thumbnailUrl ? { thumbnailUrl: asset.thumbnailUrl } : {}),
      }));
      const payloadInsert = await serviceSupabase
        .from(allImages ? 'message_image' : 'message_file')
        .insert({
          message_id: messageInsert.data.id,
          org_id: input.orgId,
          payload: {
            attachments,
            ...(input.content?.trim() ? { text: input.content.trim() } : {}),
          },
          created_at: now,
          created_by: actor.profile.id,
          updated_at: now,
          updated_by: actor.profile.id,
        });
      if (payloadInsert.error) {
        throw new InternalServerErrorException(payloadInsert.error.message);
      }

      const assetTable = allImages ? 'channel_media' : 'channel_files';
      const assetRows = input.assets.map((asset) =>
        allImages
          ? {
              org_id: input.orgId,
              channel_id: input.channelId,
              message_id: messageInsert.data.id,
              sender_profile_id: actor.profile.id,
              type: 'image',
              url: asset.storagePath,
              name: asset.name,
              created_at: now,
              created_by: actor.profile.id,
              updated_at: now,
              updated_by: actor.profile.id,
            }
          : {
              org_id: input.orgId,
              channel_id: input.channelId,
              message_id: messageInsert.data.id,
              sender_profile_id: actor.profile.id,
              kind: 'file',
              url: asset.storagePath,
              name: asset.name,
              mime_type: asset.mimeType ?? null,
              size: asset.size ?? null,
              created_at: now,
              created_by: actor.profile.id,
              updated_at: now,
              updated_by: actor.profile.id,
            },
      );
      const assetInsert = await serviceSupabase.from(assetTable).insert(assetRows);
      if (assetInsert.error) {
        throw new InternalServerErrorException(assetInsert.error.message);
      }

      const visibilityAudience = resolveVisibilityAudienceFromMessageRow({
        visibilityType:
          (messageInsert.data as { visibility_type?: string | null }).visibility_type ??
          null,
        visibilityUserIds:
          (messageInsert.data as { visibility_user_ids?: string[] | null })
            .visibility_user_ids ?? null,
      });

      await this.bumpThreadReplyCount({
        accessToken,
        threadId,
        threadCreated,
        now,
        currentProfileId: actor.profile.id,
      });

      return { id: messageInsert.data.id };
    } catch (error) {
      this.logger.error('sendFilesMessage failed', {
        error: error instanceof Error ? error.message : String(error),
        orgId: input.orgId,
        channelId: input.channelId,
        senderProfileId: input.senderProfileId,
      });
      throw error;
    }
  }

  /**
   * Deletes a message. Its sender (or a parent acting for a child sender) may delete
   * it; anyone else needs `messages.moderate`, and their deletion is recorded in the
   * organization audit log.
   */
  async deleteMessage(
    authUserId: string,
    accessToken: string,
    messageId: string,
    body: { orgId: string; profileId: string },
  ) {
    if (!body.orgId || !body.profileId) {
      throw new BadRequestException('orgId and profileId are required');
    }

    const serviceSupabase = createSupabaseServiceClient();
    const { data: message, error: messageError } = await serviceSupabase
      .from('messages')
      .select('id, org_id, channel_id, sender_profile_id, deleted_at')
      .eq('id', messageId)
      .eq('org_id', body.orgId)
      .maybeSingle<{
        id: string;
        org_id: string;
        channel_id: string;
        sender_profile_id: string;
        deleted_at: string | null;
      }>();
    if (messageError) throw new InternalServerErrorException(messageError.message);
    if (!message || message.deleted_at) throw new NotFoundException('Message not found');

    // The deleting profile must be one the caller may act as.
    const actor = await this.resolveWritableProfile({
      authUserId,
      accessToken,
      orgId: body.orgId,
      senderProfileId: body.profileId,
    });
    const moderated = message.sender_profile_id !== actor.profile.id;
    await assertConversationAccess(
      {
        supabase: serviceSupabase,
        orgId: body.orgId,
        channelId: message.channel_id,
        authUserId,
        profileId: actor.profile.id,
      },
      moderated ? 'moderate' : 'change-own',
    );

    const now = new Date().toISOString();
    const { error } = await serviceSupabase
      .from('messages')
      .update({
        deleted_at: now,
        deleted_by: body.profileId,
        updated_at: now,
        updated_by: body.profileId,
      })
      .eq('org_id', body.orgId)
      .eq('id', messageId);

    if (error) throw new InternalServerErrorException(error.message);
    // The activity the message made goes with it.
    await recallMessageActivities(serviceSupabase, {
      orgId: body.orgId,
      messageId,
      actorProfileId: body.profileId,
      now,
    });
    if (moderated) {
      await recordOrgAuditEvent(serviceSupabase, {
        orgId: body.orgId,
        actorAccountId: actor.accountId,
        action: 'message.moderated',
        targetType: 'message',
        targetId: messageId,
        details: {
          channelId: message.channel_id,
          senderProfileId: message.sender_profile_id,
        },
      });
    }
    return { success: true };
  }

  /** Collapses or shows a person's own message for everyone reading it. */
  async setMessageHidden(
    authUserId: string,
    messageId: string,
    body: { orgId: string; profileId: string; isHidden: boolean },
  ) {
    if (typeof body.isHidden !== 'boolean') {
      throw new BadRequestException('isHidden is required');
    }
    const supabase = createSupabaseServiceClient();
    const actor = await resolveActingProfile({
      supabase,
      authUserId,
      orgId: body.orgId,
      profileId: body.profileId,
    });
    const { data: message, error } = await supabase
      .from('messages')
      .select('id, channel_id, sender_profile_id')
      .eq('id', messageId)
      .eq('org_id', body.orgId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string; channel_id: string; sender_profile_id: string }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!message) throw new NotFoundException('Message not found');
    if (message.sender_profile_id !== actor.profile.id) {
      throw new ForbiddenException('You can only hide your own messages');
    }
    await assertConversationAccess(
      {
        supabase,
        orgId: body.orgId,
        channelId: message.channel_id,
        authUserId,
        profileId: actor.profile.id,
      },
      'change-own',
    );

    const { error: updateError } = await supabase
      .from('messages')
      .update({ is_hidden: body.isHidden, updated_by: actor.profile.id })
      .eq('id', messageId)
      .eq('org_id', body.orgId);
    if (updateError) throw new InternalServerErrorException(updateError.message);
    return { success: true };
  }

  async fetchLinkPreview(url: string) {
    if (!url?.trim()) {
      throw new BadRequestException('url is required');
    }
    if (!isSafeLinkPreviewUrl(url)) {
      throw new BadRequestException('url is not allowed');
    }
    return fetchLinkPreviewMetadata(url, {
      resolveHost: resolveLinkPreviewHost,
      fetchFrom: fetchLinkPreviewFrom,
    });
  }
}
