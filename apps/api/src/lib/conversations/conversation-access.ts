import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import {
  canTakePart,
  CONVERSATION_REFUSAL_MESSAGES,
  type ConversationAccessVM,
} from '@iconicedu/shared-types';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

export type ConversationAccessInput = {
  supabase: SupabaseServiceClient;
  orgId: string;
  channelId: string;
  authUserId: string;
  /** Who they act as: their own profile, or a linked child's. */
  profileId: string;
};

export type ConversationAction =
  | 'read'
  | 'post'
  | 'reply'
  | 'react'
  | 'pin'
  | 'moderate'
  | 'join'
  | 'leave'
  | 'add-people'
  /** Editing, hiding, deleting or un-reacting: changing what they already did there. */
  | 'change-own';

/** Said when the conversation is open to them but this one action isn't. */
const ACTION_REFUSALS: Partial<Record<ConversationAction, string>> = {
  reply: 'Replies in threads are off in this channel.',
  react: 'Reactions are off in this channel.',
  pin: 'Pinning needs the Moderate messages permission, or a tutor or manager of this channel',
  moderate:
    'Deleting other people’s messages needs the Moderate messages permission, and is not possible in direct messages.',
  'add-people':
    'You can only add people to a direct or group message you are in. Ask the academy to add them to this channel.',
  join: 'This channel can’t be joined. Ask the academy to add you.',
  leave: 'Everyone in this channel’s audience is a member, so it can’t be left.',
};

/**
 * What someone may do in a conversation, from `resolve_conversation_access` (ADR-028 §3).
 * The API writes with the service role, which skips row-level security, so every
 * conversation write asks this first.
 */
export async function resolveConversationAccess(
  input: ConversationAccessInput,
): Promise<ConversationAccessVM> {
  const { data, error } = await input.supabase.rpc('resolve_conversation_access', {
    _org_id: input.orgId,
    _channel_id: input.channelId,
    _auth_user_id: input.authUserId,
    _profile_id: input.profileId,
  });
  if (error || !data) {
    throw new InternalServerErrorException(
      error?.message ?? 'Unable to check access to this conversation',
    );
  }
  return data as ConversationAccessVM;
}

export function isConversationActionAllowed(
  access: ConversationAccessVM,
  action: ConversationAction,
): boolean {
  switch (action) {
    case 'read':
      return access.canRead;
    case 'post':
      return access.canPost;
    case 'reply':
      return access.canReply;
    case 'react':
      return access.canReact;
    case 'pin':
      return access.canPin;
    case 'moderate':
      return access.canModerate;
    case 'join':
      return access.canJoin;
    case 'leave':
      return access.canLeave;
    case 'add-people':
      return access.canAddPeople;
    case 'change-own':
      return canTakePart(access);
  }
}

function refusalMessage(access: ConversationAccessVM, action: ConversationAction) {
  const closed =
    access.reason === 'archived' ||
    access.reason === 'inactive_account' ||
    access.reason === 'no_access';
  // The switch is only the reason when they could otherwise take part.
  const switchedOff =
    (action !== 'reply' || access.canPost) &&
    (action !== 'react' || access.isMember || access.mode === 'support');
  return (
    (!closed && switchedOff && ACTION_REFUSALS[action]) ||
    CONVERSATION_REFUSAL_MESSAGES[access.reason ?? 'no_access']
  );
}

/** Refuses with a reason people can read; returns the access when allowed. */
export async function assertConversationAccess(
  input: ConversationAccessInput,
  action: ConversationAction,
): Promise<ConversationAccessVM> {
  const access = await resolveConversationAccess(input);
  if (isConversationActionAllowed(access, action)) return access;

  throw new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    message: refusalMessage(access, action),
    reason: access.reason,
  });
}
