import type { AdminChannelParticipantVM } from './admin-channels';
import type { MessageReportReason } from './message-reports';

/**
 * Reading any conversation for safeguarding, with `messages.audit` (ADR-028 §5): direct and
 * group messages, and every channel with its threads. Read only, through the API, and each
 * audit is in the organization's audit log.
 */

export const AUDIT_REASON_MIN_LENGTH = 10;
export const AUDIT_REASON_MAX_LENGTH = 500;

/** Shown to the people in a direct or group message. */
export const CONVERSATION_REVIEW_NOTICE =
  'Academy staff can review this conversation for safety.';

/**
 * The private kinds of conversation, whose members are told that staff can review them. Every
 * organization has an owner, and owners always hold `messages.audit`, so these can always be
 * reviewed. Channels can be audited too, but were never private from staff.
 * The review notice follows this rule, never a feature flag: people are told whenever review is
 * possible (ADR-028 §5).
 */
export const REVIEWABLE_CONVERSATION_KINDS = ['dm', 'group_dm'] as const;

export type ReviewableConversationKind = (typeof REVIEWABLE_CONVERSATION_KINDS)[number];

/** Whether to show the people in a conversation of this kind the review notice. */
export function isReviewableConversation(
  kind: string | null | undefined,
): kind is ReviewableConversationKind {
  return (REVIEWABLE_CONVERSATION_KINDS as readonly string[]).includes(kind ?? '');
}

/** Reading on within this time belongs to the audit already recorded. */
export const AUDIT_SESSION_MINUTES = 30;

/** `GET /conversation-audit/:orgId/:channelId`: who is in it, before anything is read. */
export type AuditableConversation = {
  channelId: string;
  kind: 'dm' | 'group_dm' | 'channel';
  /** A channel's name; null for direct and group messages, named after the people in them. */
  title: string | null;
  status: 'active' | 'archived';
  /** The people in a direct or group message. Empty for a channel, which can have hundreds. */
  participants: Pick<AdminChannelParticipantVM, 'id' | 'displayName' | 'kind'>[];
  memberCount: number;
  /**
   * A support channel. Confidential questions, and those in a topic kept to one team, are
   * left out for anyone who may not answer them.
   */
  isSupport: boolean;
  /** When the conversation last changed; null when nothing was ever sent. */
  lastMessageAt: string | null;
};

/** `POST /conversation-audit/:orgId/:channelId/messages` */
export type ConversationAuditRequest = {
  /** Why it is being read; kept in the audit log. */
  reason: string;
  /** The last page's `nextCursor`, for older messages. */
  before?: string | null;
  /** The replies to this message, instead of the conversation's own messages. */
  threadParentId?: string | null;
};

/** `POST /conversation-audit/:orgId/:channelId/messages/:messageId/flag`, once it was audited. */
export type FlagAuditedMessageRequest = {
  reason: MessageReportReason;
  note?: string | null;
};

export type AuditedMessage = {
  id: string;
  /** Set on a reply in a thread. */
  threadParentId: string | null;
  /** Replies the reader can open, deleted ones included. */
  replyCount: number;
  lastReplyAt: string | null;
  sender: AdminChannelParticipantVM;
  type: string;
  createdAt: string;
  /** Null when the message has no words, or they were erased. */
  text: string | null;
  /** The other words on a card, such as a homework's title and instructions. */
  details: string[];
  /** The message it quotes. */
  replyTo: { senderName: string; snippet: string } | null;
  /** Who could see it besides its sender; null when everyone in the conversation could. */
  visibleTo: string[] | null;
  attachments: Array<{
    name: string;
    url: string | null;
    kind: 'image' | 'audio' | 'file';
  }>;
  reactions: Array<{ emoji: string; count: number }>;
  /** What it said before each edit, oldest first. */
  earlierVersions: Array<{ text: string; replacedAt: string }>;
  isHidden: boolean;
  deletedAt: string | null;
  deletedByName: string | null;
  /** Deleted long enough ago that its content is gone. */
  isErased: boolean;
  /** The reader has an open report of it. Never says whether anyone else does. */
  isFlaggedByMe: boolean;
};

export type ConversationAuditPage = {
  conversation: AuditableConversation;
  /** Oldest first. Replies in threads are asked for on their own, with `threadParentId`. */
  messages: AuditedMessage[];
  nextCursor: string | null;
};
