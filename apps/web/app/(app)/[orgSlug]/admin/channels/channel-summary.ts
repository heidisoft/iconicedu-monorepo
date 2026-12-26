import {
  AUDIENCE_KIND_LABELS,
  CHANNEL_AUDIENCE_KINDS,
  POSTING_POLICY_DETAILS,
  type ChannelAudienceKind,
  type ChannelMembershipVM,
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
  membership?: ChannelMembershipVM | null;
}): { see: string; post: string } {
  const { type, visibility, postingPolicy, allowThreads, membership } = input;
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
  const who = audienceWords(membership?.audienceKinds ?? null);
  if (type === 'community') {
    return {
      see: `Members, and people who may moderate the community. ${who} can find it, and join by agreeing to its rules. Never students.`,
      post: 'Members. A moderator checks first posts, links and contact details.',
    };
  }
  const open = membership ? membership.joinMode === 'open' : visibility === 'public';
  const see =
    membership?.joinMode === 'automatic'
      ? `${who}: everyone, added as they sign up. Also staff who may view all channels.`
      : open
        ? `Members, and staff who may view all channels. ${who} can find and join it.`
        : 'Members, and staff who may view all channels.';
  const post = {
    everyone: open ? `Members, and ${lower(who)}. Posting adds them.` : 'Members.',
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

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** "Parents, tutors and staff"; everyone when no audience is chosen. */
export function audienceWords(kinds: readonly ChannelAudienceKind[] | null): string {
  if (!kinds?.length || kinds.length === CHANNEL_AUDIENCE_KINDS.length) {
    return 'Anyone in the organization';
  }
  const words = CHANNEL_AUDIENCE_KINDS.filter((kind) => kinds.includes(kind)).map(
    (kind, index) =>
      index ? lower(AUDIENCE_KIND_LABELS[kind]) : AUDIENCE_KIND_LABELS[kind],
  );
  return words.length > 1
    ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
    : words[0];
}
