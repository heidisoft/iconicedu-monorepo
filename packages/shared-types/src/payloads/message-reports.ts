import type { OrgPermissionKey } from './org-access';

/**
 * Reports and moderation (ADR-028 §5, §10). Anyone can report a message they can read.
 * Staff with `messages.moderate` handle reports; confidential ones (a child's safety, or a
 * confidential support request) go to `support.confidential` holders only.
 */

/** Either one opens the moderation queue; each sees only the reports it handles. */
export const MODERATION_PERMISSIONS = [
  'messages.moderate',
  'support.confidential',
] as const satisfies readonly OrgPermissionKey[];

export const MESSAGE_REPORT_REASONS = [
  'child_safety',
  'bullying',
  'inappropriate',
  'privacy',
  'spam',
  'other',
] as const;
export type MessageReportReason = (typeof MESSAGE_REPORT_REASONS)[number];

export const MESSAGE_REPORT_REASON_DETAILS: Record<
  MessageReportReason,
  { label: string; description: string }
> = {
  child_safety: {
    label: 'A child may not be safe',
    description: 'Goes straight to the people responsible for safety.',
  },
  bullying: {
    label: 'Bullying or threats',
    description: 'Hurtful, or aimed at someone.',
  },
  inappropriate: {
    label: 'Inappropriate content',
    description: 'Not suitable here.',
  },
  privacy: {
    label: 'Private information',
    description: 'Shares someone’s personal details.',
  },
  spam: { label: 'Spam or advertising', description: 'Unwanted or misleading.' },
  other: { label: 'Something else', description: 'Tell us in the note.' },
};

export const MESSAGE_REPORT_NOTE_MAX_LENGTH = 1000;

export function isMessageReportReason(value: unknown): value is MessageReportReason {
  return (MESSAGE_REPORT_REASONS as readonly unknown[]).includes(value);
}

/** `POST /message-reports`. */
export type MessageReportPayload = {
  orgId: string;
  /** Who is reporting: their own profile, or a linked child's. */
  profileId: string;
  messageId: string;
  reason: MessageReportReason;
  note?: string | null;
};

/** What the reporter is told; never who else reported or what is decided. */
export type MessageReportReceipt = { reported: true };

export const MODERATION_VIEWS = ['open', 'closed'] as const;
export type ModerationView = (typeof MODERATION_VIEWS)[number];

export type MessageReportOutcome = 'dismissed' | 'actioned';
export const MESSAGE_REPORT_OUTCOME_LABELS: Record<MessageReportOutcome, string> = {
  dismissed: 'Closed without action',
  actioned: 'Action taken',
};

/** How long posting can be paused, in hours. */
export const POSTING_PAUSE_OPTIONS = [
  { hours: 1, label: '1 hour' },
  { hours: 24, label: '1 day' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '1 week' },
  { hours: 720, label: '30 days' },
] as const;

export function isPostingPauseHours(value: unknown): value is number {
  return POSTING_PAUSE_OPTIONS.some(({ hours }) => hours === value);
}

export type ModerationPersonVM = {
  /** Null once their profile is gone. */
  profileId: string | null;
  displayName: string;
  /** Profile kind: guardian, educator, child or staff. */
  kind: string | null;
};

export type MessageReportVM = {
  id: string;
  reason: MessageReportReason;
  isConfidential: boolean;
  status: 'open' | 'closed';
  outcome: MessageReportOutcome | null;
  /** Null when the conversation is gone. */
  conversation: { kind: 'dm' | 'group_dm' | 'channel'; label: string } | null;
  /** Who wrote the message. */
  subject: ModerationPersonVM;
  reporter: ModerationPersonVM;
  snippet: string | null;
  createdAt: string;
  closedAt: string | null;
  /** Other open reports of the same message that this reader can see. */
  otherReports: number;
};

export type ReportedMessageVM = {
  id: string;
  isReported: boolean;
  senderName: string;
  createdAt: string;
  text: string | null;
  /** `url` is null once the file is gone. */
  attachments: Array<{ name: string; url: string | null }>;
};

export type MessageReportEventKind =
  | 'reported'
  | 'message_removed'
  | 'posting_paused'
  | 'account_suspended'
  | 'closed';

export type MessageReportEventVM = {
  id: string;
  kind: MessageReportEventKind;
  actorName: string | null;
  details: Record<string, unknown>;
  createdAt: string;
};

export type MessageReportDetailVM = MessageReportVM & {
  note: string | null;
  /** The message and those around it, as they were when it was reported. */
  messages: ReportedMessageVM[];
  /** Empty because the retention period after closing has passed. */
  isErased: boolean;
  /** Whether the message is already deleted, by anyone. */
  isMessageDeleted: boolean;
  events: MessageReportEventVM[];
  /** What this reader may do about the person; the API checks again. */
  canPause: boolean;
  canSuspend: boolean;
};

export type ModerationQueueResponse = {
  reports: MessageReportVM[];
  openCount: number;
};

/** `POST /message-reports/:id/actions`. */
export type MessageReportAction =
  | { action: 'remove' }
  | { action: 'pause'; hours: number }
  | { action: 'suspend' }
  | { action: 'close' };

export const MESSAGE_REPORT_ACTIONS = ['remove', 'pause', 'suspend', 'close'] as const;

/** Someone who can't post for now, or whose account is suspended. */
export type MemberRestrictionVM = {
  accountId: string;
  displayName: string;
  kind: 'pause' | 'suspension';
  /** When a pause ends; a suspension lasts until it is lifted. */
  endsAt: string | null;
  canLift: boolean;
};
