import type {
  IANATimezone,
  IdsBaseVM,
  ISODateTime,
  UUID,
} from '@iconicedu/shared-types/shared/shared';
import type { UserProfileVM } from '@iconicedu/shared-types/vm/profile';
import type {
  MessageReactionCountRow,
  MessageReactionRow,
  MessageRow,
  ThreadParticipantRow,
  ThreadRow,
} from '@iconicedu/shared-types/rows/message';
import type { LiveSessionProviderVM } from '@iconicedu/shared-types/vm/channel';

export interface ReactionVM {
  emoji: string;
  count: number;
  reactedByMe?: boolean;
  sampleUserIds?: UUID[];
}

export interface ChannelReadStateVM {
  channelId: UUID;
  lastReadMessageId?: UUID;
  lastReadAt?: ISODateTime;
  unreadCount: number;
  threadUnreadCount?: number;
  /** True when the user explicitly marked this channel unread, as opposed to it having unread messages. */
  isManuallyUnread?: boolean;
}

export interface ThreadReadStateVM {
  threadId: UUID;
  channelId?: UUID;
  lastReadMessageId?: UUID;
  lastReadAt?: ISODateTime;
  unreadCount?: number;
}

export type AttachmentTypeVM = 'image' | 'file' | 'design-file';

export interface BaseAttachmentVM {
  type: AttachmentTypeVM;
  url: string;
  name: string;
}

export interface ImageAttachmentVM extends BaseAttachmentVM {
  type: 'image';
  storagePath?: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
}

export interface FileAttachmentVM extends BaseAttachmentVM {
  type: 'file';
  storagePath?: string;
  size?: number;
  mimeType?: string;
}

export interface DesignFileAttachmentVM extends BaseAttachmentVM {
  type: 'design-file';
  tool: 'figma' | 'sketch' | 'adobe-xd' | 'canva' | 'other';
  version?: string;
  lastModified?: ISODateTime;
  thumbnail?: string;
}

export type AttachmentVM = ImageAttachmentVM | FileAttachmentVM | DesignFileAttachmentVM;

export interface ThreadVM {
  ids: IdsBaseVM;

  parent: {
    messageId: UUID;
    snippet?: string | null;
    authorId?: UUID | null;
    authorName?: string | null;
  };

  stats: {
    messageCount: number;
    lastReplyAt: ISODateTime;
  };

  participants: UserProfileVM[];

  readState?: ThreadReadStateVM;

  /**
   * The newest replies, oldest first, embedded in a channel page when the
   * client asks for a thread preview (`threadPreview` on GET /messages). Absent
   * when no preview was requested. Older replies page in from
   * GET /messages/thread with a `before` cursor at the first preview reply.
   */
  previewReplies?: MessageVM[];
}

export type MessagesRightPanelIntent =
  | { key: 'channel_info' }
  | { key: 'saved' }
  | { key: 'profile'; userId: UUID }
  | { key: 'thread'; threadId: UUID }
  | { key: 'pinned' }
  | { key: 'search' }
  | { key: 'scheduled' };

export type MessagesRightPanelIntentKey = MessagesRightPanelIntent['key'];

export interface MessagesRightSidebarState {
  isOpen: boolean;
  intent: MessagesRightPanelIntent | null;
  width?: number;
}

export type MessagesRightPanelRegistry<T> = Record<MessagesRightPanelIntentKey, T>;

export type MessageVisibilityVM =
  | { type: 'all' }
  | { type: 'sender-only' }
  | { type: 'recipient-only'; userId: UUID }
  | { type: 'specific-users'; userIds: UUID[] };

export type MessageTypeVM =
  | 'text'
  | 'image'
  | 'file'
  | 'design-file-update'
  | 'payment-reminder'
  | 'event-reminder'
  | 'feedback-request'
  | 'lesson-assignment'
  | 'progress-update'
  | 'session-booking'
  | 'session-complete'
  | 'session-summary'
  | 'homework-submission'
  | 'link-preview'
  | 'audio-recording'
  | 'live-session-started';

export interface MessageCoreVM {
  type: MessageTypeVM;
  sender: UserProfileVM;
  createdAt: ISODateTime;
  visibility: MessageVisibilityVM;
}

export interface MessageStateVM {
  isEdited?: boolean;
  editedAt?: ISODateTime;
  isSaved?: boolean;
  isHidden?: boolean;
}

export interface MessageMentionVM {
  profileId: UUID;
  displayName: string;
  start: number;
  end: number;
}

/** A compact, denormalized snapshot of the message being replied to, so it can render inline without an extra fetch. */
export interface MessageReplyReferenceVM {
  messageId: UUID;
  senderId: UUID;
  senderName: string;
  snippet: string;
  type: MessageTypeVM;
  /** True when the referenced message is deleted, hidden, or otherwise no longer accessible to the viewer. */
  isUnavailable?: boolean;
}

export interface MessageSocialVM {
  reactions: ReactionVM[];
  thread?: ThreadVM;
  replyTo?: MessageReplyReferenceVM;
}

/** Fetched, cacheable metadata for a link preview card. */
export interface LinkPreviewMetadataVM {
  url: string;
  title: string;
  description?: string;
  imageUrl?: string;
  siteName?: string;
  favicon?: string;
}

/** An announcement marked urgent, or asking people to confirm they read it. */
export interface MessageNoticeVM {
  urgent: boolean;
  asksAcknowledgement: boolean;
  acknowledgedByMe: boolean;
  acknowledgedCount: number;
}

/** Who confirmed reading an announcement; shown to its poster and moderators. */
export interface MessageAcknowledgementsVM {
  messageId: UUID;
  memberCount: number;
  people: Array<{ profileId: UUID; displayName: string; acknowledgedAt: ISODateTime }>;
}

interface BaseMessageVM {
  ids: IdsBaseVM;
  core: MessageCoreVM;
  social: MessageSocialVM;
  state?: MessageStateVM;
  notice?: MessageNoticeVM;
}

export interface TextMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'text' };
  content: { text: string; mentions?: MessageMentionVM[] };
}

export interface ImageMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'image' };
  content?: { text?: string };
  attachment: ImageAttachmentVM;
  attachments?: ImageAttachmentVM[];
}

export interface FileMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'file' };
  content?: { text?: string };
  attachment: FileAttachmentVM;
  attachments?: FileAttachmentVM[];
}

export interface DesignFileUpdateMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'design-file-update' };
  content?: { text?: string };
  attachment: DesignFileAttachmentVM;

  diff?: {
    changesSummary?: string[];
    previousVersion?: string;
  };
}

export interface PaymentReminderMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'payment-reminder' };
  content: { text: string };
  payment: {
    amount: number;
    currency: string;
    dueAt: ISODateTime;
    status: 'pending' | 'paid' | 'overdue';
    invoiceId?: string;
    description?: string;
  };
}

export interface EventReminderMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'event-reminder' };
  content: { text: string };
  event: {
    status?: string | null;
    title: string;
    startAt: ISODateTime;
    endAt?: ISODateTime;
    timezone?: IANATimezone;
    location?: string;
    meetingLink?: string;
    attendees?: UserProfileVM[];
    isAllDay?: boolean;
  };
}

export interface FeedbackRequestMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'feedback-request' };
  content?: { text?: string };
  feedback: {
    prompt: string;
    sessionTitle?: string | null;
    classSessionId?: UUID | null;
    classroomId?: UUID | null;
    channelId?: UUID | null;
    occurrenceStart?: ISODateTime | null;
    sourceEventId?: UUID | null;
    sessionCompletionId?: UUID | null;
    submittedAt?: ISODateTime | null;
    rating?: number | null;
    comment?: string | null;
  };
}

export interface LessonAssignmentMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'lesson-assignment' };
  content: { text: string };
  assignment: {
    kind?: 'homework' | 'lesson';
    title: string;
    description: string;
    dueAt: ISODateTime;
    subject: string;
    attachments?: AttachmentVM[];
    estimatedDuration?: number;
    difficulty?: 'beginner' | 'intermediate' | 'advanced';
  };
}

export interface ProgressUpdateMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'progress-update' };
  content: { text: string };
  progress: {
    subject: string;
    metric: string;
    previousValue: number;
    currentValue: number;
    targetValue?: number;
    improvement: number;
    summary: string;
  };
}

export interface SessionBookingMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'session-booking' };
  content: { text: string };
  session: {
    title: string;
    subject: string;
    startAt: ISODateTime;
    endAt?: ISODateTime;
    timezone?: IANATimezone;
    durationMinutes: number;
    meetingLink?: string;
    location?: string;
    status: 'scheduled' | 'confirmed' | 'cancelled' | 'completed';
    topics?: string[];
  };
}

export interface SessionCompleteMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'session-complete' };
  content?: { text?: string };
  session: {
    title: string;
    startAt: ISODateTime;
    endAt?: ISODateTime;
    timezone?: IANATimezone;
    completedAt?: ISODateTime | null;
  };
}

export interface SessionSummaryMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'session-summary' };
  content?: { text?: string };
  session: {
    title: string;
    startAt: ISODateTime;
    timezone?: IANATimezone;
    durationMinutes?: number;
    summary: string;
    highlights?: string[];
    nextSteps?: string[];
  };
}

export interface HomeworkSubmissionMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'homework-submission' };
  content: { text: string };
  homework: {
    assignmentTitle: string;
    submittedAt: ISODateTime;
    attachments: AttachmentVM[];
    status: 'submitted' | 'graded' | 'needs-revision';
    grade?: string;
    feedback?: string;
  };
}

export interface LinkPreviewMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'link-preview' };
  content?: { text?: string; mentions?: MessageMentionVM[] };
  link: LinkPreviewMetadataVM;
}

export interface AudioRecordingMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'audio-recording' };
  content?: { text?: string };
  audio: {
    url: string;
    storagePath?: string;
    durationSeconds: number;
    waveform?: number[];
    fileSize?: number;
    mimeType?: string;
  };
}

export interface LiveSessionStartedMessageVM extends BaseMessageVM {
  core: MessageCoreVM & { type: 'live-session-started' };
  content?: { text?: string };
  liveSession: {
    sessionId: UUID;
    provider: LiveSessionProviderVM;
    title: string;
    joinUrl: string;
    startedByProfileId: UUID;
    startedByDisplayName: string;
    startedAt: ISODateTime;
    endsAt?: ISODateTime | null;
    occurrenceKey?: ISODateTime | null;
    occurrenceLabel?: string | null;
    status: 'live' | 'ended';
  };
}

export type MessageVM =
  | TextMessageVM
  | ImageMessageVM
  | FileMessageVM
  | DesignFileUpdateMessageVM
  | PaymentReminderMessageVM
  | EventReminderMessageVM
  | FeedbackRequestMessageVM
  | LessonAssignmentMessageVM
  | ProgressUpdateMessageVM
  | SessionBookingMessageVM
  | SessionCompleteMessageVM
  | SessionSummaryMessageVM
  | HomeworkSubmissionMessageVM
  | LinkPreviewMessageVM
  | AudioRecordingMessageVM
  | LiveSessionStartedMessageVM;

// ─── Pinning (issue #264 P2) ────────────────────────────────────────────────

export interface PinnedMessageVM {
  message: MessageVM;
  pinnedBy: UserProfileVM;
  pinnedAt: ISODateTime;
}

// ─── Search (issue #264 P2) ─────────────────────────────────────────────────
// Scoped to text messages within a single channel for this pass — see PR
// notes for why attachment-caption search across the other message payload
// tables is a deliberate follow-up rather than part of this cut.

export interface MessageSearchFiltersVM {
  senderProfileId?: UUID;
  createdAfter?: ISODateTime;
  createdBefore?: ISODateTime;
}

export interface MessageSearchResultVM {
  message: MessageVM;
  /** Case-insensitive substring ranges of the query match within the message's text, for client-side highlighting. */
  matchRanges: Array<{ start: number; end: number }>;
}

// ─── Scheduled send (issue #264 P2) ─────────────────────────────────────────

export type ScheduledMessageStatusVM = 'pending' | 'sent' | 'canceled' | 'failed';

export interface ScheduledMessageVM {
  ids: IdsBaseVM;
  channelId: UUID;
  senderProfileId: UUID;
  content: string;
  mentions?: MessageMentionVM[];
  threadParentId?: UUID | null;
  threadId?: UUID | null;
  sendAt: ISODateTime;
  timezone?: IANATimezone | null;
  status: ScheduledMessageStatusVM;
  dispatchedMessageId?: UUID | null;
  lastError?: string | null;
  urgent?: boolean;
  askAcknowledgement?: boolean;
}

/**
 * Messages as the person's session sees them, with what web needs to build their views
 * (`GET /messages/rows`): each message's typed payload, its reactions with the reacting
 * people's profile ids, and which of them the profile saved.
 */
export interface MessageRowsVM {
  /** Oldest first. */
  messages: MessageRow[];
  /** For a page of a channel: whether older messages remain, and the cursor to them. */
  hasMore: boolean;
  nextCursor: string | null;
  payloads: { message_id: string; payload: Record<string, unknown> }[];
  reactionCounts: MessageReactionCountRow[];
  reactions: MessageReactionRow[];
  /** The profile of each account that reacted. */
  reactionProfiles: { id: string; account_id: string }[];
  savedMessageIds: string[];
}

/** Threads with their participants (`GET /messages/thread-rows`). */
export interface ThreadRowsVM {
  threads: ThreadRow[];
  participants: ThreadParticipantRow[];
}
