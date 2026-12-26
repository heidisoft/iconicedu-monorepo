import type { AdminChannelParticipantVM } from './admin-channels';

/**
 * Reading direct and group messages for safeguarding, with `messages.audit` (ADR-028 §5).
 * Read only, through the API, and each audit is in the organization's audit log.
 */

export const AUDIT_REASON_MIN_LENGTH = 10;
export const AUDIT_REASON_MAX_LENGTH = 500;

/** Shown to the people in a direct or group message. */
export const CONVERSATION_REVIEW_NOTICE =
  'Academy staff can review this conversation for safety.';

/**
 * The kinds of conversation holders of `messages.audit` can read. Every organization has an
 * owner, and owners always hold `messages.audit`, so these conversations can always be reviewed.
 * The review notice follows this rule, never a feature flag: people are told whenever review is
 * possible (ADR-028 §5).
 */
export const REVIEWABLE_CONVERSATION_KINDS = ['dm', 'group_dm'] as const;

export type ReviewableConversationKind = (typeof REVIEWABLE_CONVERSATION_KINDS)[number];

/** Whether staff can review a conversation of this kind, and so whether to show the notice. */
export function isReviewableConversation(
  kind: string | null | undefined,
): kind is ReviewableConversationKind {
  return (REVIEWABLE_CONVERSATION_KINDS as readonly string[]).includes(kind ?? '');
}

/** Reading on within this time belongs to the audit already recorded. */
export const AUDIT_SESSION_MINUTES = 30;

export type AuditableConversation = {
  channelId: string;
  kind: 'dm' | 'group_dm';
  status: 'active' | 'archived';
  participants: Pick<AdminChannelParticipantVM, 'id' | 'displayName' | 'kind'>[];
  /** When the conversation last changed; null when nothing was ever sent. */
  lastMessageAt: string | null;
};

/** `GET /conversation-audit/:orgId?search=`: whose conversations could be read. */
export type AuditableConversationsResponse = {
  conversations: AuditableConversation[];
  /** More matched than are shown; the search should be narrowed. */
  hasMore: boolean;
};

/** `POST /conversation-audit/:orgId/:channelId/messages` */
export type ConversationAuditRequest = {
  /** Why it is being read; kept in the audit log. */
  reason: string;
  /** The last page's `nextCursor`, for older messages. */
  before?: string | null;
};

export type AuditedMessage = {
  id: string;
  /** Set on a reply in a thread. */
  threadParentId: string | null;
  sender: { id: string; displayName: string; kind: string };
  type: string;
  createdAt: string;
  /** Null when the message has no words, or they were erased. */
  text: string | null;
  attachments: Array<{ name: string; url: string | null }>;
  reactions: Array<{ emoji: string; count: number }>;
  /** What it said before each edit, oldest first. */
  earlierVersions: Array<{ text: string; replacedAt: string }>;
  isHidden: boolean;
  deletedAt: string | null;
  deletedByName: string | null;
  /** Deleted long enough ago that its content is gone. */
  isErased: boolean;
};

export type ConversationAuditPage = {
  conversation: AuditableConversation;
  /** Oldest first. */
  messages: AuditedMessage[];
  nextCursor: string | null;
};
