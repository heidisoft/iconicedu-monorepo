import {
  POSTING_POLICY_DETAILS,
  type ChannelVisibility,
  type ConversationType,
  type PostingPolicyKind,
} from '@iconicedu/shared-types';

/**
 * Who can see and post in a conversation, in plain words. It describes what
 * `resolve_conversation_access` in the database enforces; keep the two in step.
 */
export function describeConversation(input: {
  type: ConversationType;
  visibility: ChannelVisibility;
  postingPolicy: PostingPolicyKind;
  allowThreads: boolean;
}): { see: string; post: string } {
  const { type, visibility, postingPolicy, allowThreads } = input;
  if (type === 'direct' || type === 'group') {
    return {
      see: 'The people in it, a student’s guardians, and staff who may audit direct messages.',
      post: 'Only the people in it.',
    };
  }
  if (type === 'support') {
    return {
      see: 'Each person sees their own questions. Support staff see everyone’s.',
      post: 'Anyone it is open to can ask. Support staff answer.',
    };
  }
  const see =
    visibility === 'public'
      ? 'Members, and staff who may view all channels. Anyone in the organization can join.'
      : 'Members, and staff who may view all channels.';
  const post = {
    everyone:
      visibility === 'public'
        ? 'Members, and anyone in the organization. Posting adds them.'
        : 'Members.',
    'members-only': 'Members.',
    'staff-only': POSTING_POLICY_DETAILS['staff-only'].description,
    owners_only: POSTING_POLICY_DETAILS.owners_only.description,
    'read-only': 'Nobody. It only shows automatic messages.',
  }[postingPolicy];
  const replies =
    type === 'announcement' && allowThreads && postingPolicy !== 'read-only'
      ? ' Members can reply in threads.'
      : '';
  return { see, post: `${post}${replies}` };
}
