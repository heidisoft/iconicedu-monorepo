import type {
  ChannelKind,
  ChannelPostingPolicyVM,
  ChannelPurpose,
  ChannelVisibility,
} from '../vm/channel';

/**
 * The kinds of conversation staff and families see (ADR-028 §1). Worked out from the
 * stored `kind` and `purpose`, so there is no third value to keep in step.
 */
export type ConversationType =
  | 'direct'
  | 'group'
  | 'announcement'
  | 'general'
  | 'classroom'
  | 'support';

export type PostingPolicyKind = ChannelPostingPolicyVM['kind'];

export function conversationTypeOf(
  kind: ChannelKind,
  purpose: ChannelPurpose,
): ConversationType {
  if (kind === 'dm') return 'direct';
  if (kind === 'group_dm') return 'group';
  switch (purpose) {
    case 'announcements':
      return 'announcement';
    case 'learning-space':
      return 'classroom';
    case 'support':
    case 'chass-requests':
      return 'support';
    default:
      return 'general';
  }
}

export type ConversationPreset = {
  label: string;
  description: string;
  kind: ChannelKind;
  purpose: ChannelPurpose;
  /** What a new one starts with. */
  defaults: {
    visibility: ChannelVisibility;
    postingPolicy: Required<ChannelPostingPolicyVM>;
  };
  /** What staff may choose; a single value is fixed by the type. */
  allowed: {
    visibility: readonly ChannelVisibility[];
    postingPolicies: readonly PostingPolicyKind[];
    /** Whether threads and reactions can be switched. */
    switches: boolean;
  };
  /** Whether staff create it in the channel form; the rest have their own screens. */
  createdInAdmin: boolean;
};

const CHANNEL_POLICIES = [
  'everyone',
  'members-only',
  'staff-only',
  'owners_only',
  'read-only',
] as const satisfies readonly PostingPolicyKind[];

const OPEN_CONVERSATION = {
  kind: 'members-only',
  allowThreads: true,
  allowReactions: true,
} as const;

export const CONVERSATION_PRESETS: Record<ConversationType, ConversationPreset> = {
  direct: {
    label: 'Direct message',
    description: 'A private conversation between two people.',
    kind: 'dm',
    purpose: 'general',
    defaults: { visibility: 'private', postingPolicy: OPEN_CONVERSATION },
    allowed: {
      visibility: ['private'],
      postingPolicies: ['members-only'],
      switches: false,
    },
    createdInAdmin: false,
  },
  group: {
    label: 'Group message',
    description: 'A private conversation between three to nine people.',
    kind: 'group_dm',
    purpose: 'general',
    defaults: { visibility: 'private', postingPolicy: OPEN_CONVERSATION },
    allowed: {
      visibility: ['private'],
      postingPolicies: ['members-only'],
      switches: false,
    },
    createdInAdmin: false,
  },
  announcement: {
    label: 'Announcements',
    description: 'News from the academy. Members read it; staff write it.',
    kind: 'channel',
    purpose: 'announcements',
    defaults: {
      visibility: 'private',
      postingPolicy: { kind: 'staff-only', allowThreads: false, allowReactions: false },
    },
    allowed: {
      visibility: ['private', 'public'],
      postingPolicies: ['staff-only', 'owners_only', 'read-only'],
      switches: true,
    },
    createdInAdmin: true,
  },
  general: {
    label: 'General',
    description: 'A channel for conversation, by invitation or open to join.',
    kind: 'channel',
    purpose: 'general',
    defaults: { visibility: 'private', postingPolicy: OPEN_CONVERSATION },
    allowed: {
      visibility: ['private', 'public'],
      postingPolicies: CHANNEL_POLICIES,
      switches: true,
    },
    createdInAdmin: true,
  },
  classroom: {
    label: 'Classroom',
    description: 'A class’s own channel. Its members follow the class.',
    kind: 'channel',
    purpose: 'learning-space',
    defaults: { visibility: 'private', postingPolicy: OPEN_CONVERSATION },
    allowed: {
      visibility: ['private'],
      postingPolicies: ['members-only', 'staff-only', 'read-only'],
      switches: true,
    },
    createdInAdmin: false,
  },
  support: {
    label: 'Support',
    description: 'Questions for the academy. Each person sees only their own.',
    kind: 'channel',
    purpose: 'support',
    defaults: { visibility: 'public', postingPolicy: OPEN_CONVERSATION },
    allowed: {
      visibility: ['public', 'private'],
      postingPolicies: ['members-only'],
      switches: false,
    },
    createdInAdmin: true,
  },
};

export const POSTING_POLICY_DETAILS: Record<
  PostingPolicyKind,
  { label: string; description: string }
> = {
  everyone: {
    label: 'Anyone who can join',
    description: 'Members, and people who may join. Posting adds them.',
  },
  'members-only': { label: 'Members', description: 'Only people in the channel.' },
  'staff-only': {
    label: 'Staff and managers',
    description:
      'People with Post announcements, and members marked as managers. A class’s tutors are managers.',
  },
  owners_only: { label: 'Owners', description: 'Only the organization’s owners.' },
  'read-only': { label: 'Nobody', description: 'Automatic messages only.' },
};

/** Why a combination of settings isn't allowed for its type, or null when it is. */
export function conversationSettingsProblem(input: {
  type: ConversationType;
  visibility: ChannelVisibility;
  postingPolicy: PostingPolicyKind;
  allowThreads?: boolean;
  allowReactions?: boolean;
}): string | null {
  const preset = CONVERSATION_PRESETS[input.type];
  if (!preset.allowed.visibility.includes(input.visibility)) {
    return `${preset.label} can’t be ${input.visibility}`;
  }
  if (!preset.allowed.postingPolicies.includes(input.postingPolicy)) {
    return `“${POSTING_POLICY_DETAILS[input.postingPolicy].label}” isn’t a posting level for ${preset.label}`;
  }
  if (
    !preset.allowed.switches &&
    (input.allowThreads === false || input.allowReactions === false)
  ) {
    return `${preset.label} always has threads and reactions`;
  }
  return null;
}

export type ConversationMode =
  | 'member'
  | 'support'
  | 'supervisor'
  | 'observer'
  | 'visitor'
  | 'none';

export type ConversationRefusal =
  | 'no_access'
  | 'inactive_account'
  | 'archived'
  | 'observer'
  | 'supervisor'
  | 'visitor'
  | 'join_first'
  | 'staff_only'
  | 'owners_only'
  | 'system_only';

/**
 * What the caller may do in one conversation. Decided by the database function
 * `resolve_conversation_access`; apps show or hide controls from it and decide nothing.
 */
export type ConversationAccessVM = {
  mode: ConversationMode;
  /** Why posting is refused; null when they can post. */
  reason: ConversationRefusal | null;
  isMember: boolean;
  canRead: boolean;
  canPost: boolean;
  canReply: boolean;
  canReact: boolean;
  canUpload: boolean;
  canPin: boolean;
  canModerate: boolean;
  canAddPeople: boolean;
  canJoin: boolean;
};

/**
 * Whether someone is part of a conversation that is still open, so they may change what
 * they did there, be marked as reading it and show as typing. Observers are not.
 */
export function canTakePart(access: ConversationAccessVM): boolean {
  return (
    access.reason !== 'archived' &&
    (access.isMember || access.mode === 'support' || access.canPost)
  );
}

export const NO_CONVERSATION_ACCESS: ConversationAccessVM = {
  mode: 'none',
  reason: 'no_access',
  isMember: false,
  canRead: false,
  canPost: false,
  canReply: false,
  canReact: false,
  canUpload: false,
  canPin: false,
  canModerate: false,
  canAddPeople: false,
  canJoin: false,
};

/** Shown in place of the composer, and as the API's error when a write is refused. */
export const CONVERSATION_REFUSAL_MESSAGES: Record<ConversationRefusal, string> = {
  no_access: 'You do not have access to this conversation.',
  inactive_account: 'Your account is not active. Contact the academy.',
  archived: 'This conversation is archived and read-only',
  observer: 'You are viewing this conversation as staff. It is read only.',
  supervisor: 'You can read your child’s conversation, but not write in it.',
  visitor: 'Join this channel to take part.',
  join_first: 'Join this channel to post.',
  staff_only: 'Only staff and channel managers can post here.',
  owners_only: 'Only the organization’s owners can post here.',
  system_only: 'This channel only has automatic messages.',
};
