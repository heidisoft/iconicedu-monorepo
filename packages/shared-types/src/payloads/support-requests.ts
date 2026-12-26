/**
 * The support queue (ADR-028 §9). A requester keeps a normal chat in the support channel;
 * each question is a request that staff with `support.answer` own, categorize and resolve.
 * Internal notes are never messages and never reach the requester.
 */

export const SUPPORT_REQUEST_STATUSES = ['new', 'open', 'waiting', 'resolved'] as const;
export type SupportRequestStatus = (typeof SUPPORT_REQUEST_STATUSES)[number];

/** How staff see each status. */
export const SUPPORT_STATUS_LABELS: Record<SupportRequestStatus, string> = {
  new: 'New',
  open: 'Open',
  waiting: 'Waiting on requester',
  resolved: 'Resolved',
};

/** How the requester sees each status. */
export const SUPPORT_STATUS_REQUESTER_LABELS: Record<SupportRequestStatus, string> = {
  new: 'Sent',
  open: 'With support',
  waiting: 'Support replied',
  resolved: 'Resolved',
};

export const SUPPORT_REQUEST_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type SupportRequestPriority = (typeof SUPPORT_REQUEST_PRIORITIES)[number];

export const SUPPORT_PRIORITY_LABELS: Record<SupportRequestPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export const SUPPORT_REQUEST_CATEGORIES = [
  'general',
  'billing',
  'scheduling',
  'classes',
  'technical',
  'tutor_pay',
  'class_request',
  'confidential',
] as const;
export type SupportRequestCategory = (typeof SUPPORT_REQUEST_CATEGORIES)[number];

export const SUPPORT_CATEGORY_DETAILS: Record<
  SupportRequestCategory,
  {
    label: string;
    description: string;
    requesterChoosable: boolean;
    /** Who may choose it: everyone, or only tutors (ADR-036 §9). Staff can set any. */
    audience?: 'tutors';
  }
> = {
  general: {
    label: 'General',
    description: 'Anything else.',
    requesterChoosable: true,
  },
  billing: {
    label: 'Payments and invoices',
    description: 'Charges, invoices, refunds and payment methods.',
    requesterChoosable: true,
  },
  scheduling: {
    label: 'Scheduling',
    description: 'Lesson times, rescheduling and cancellations.',
    requesterChoosable: true,
  },
  classes: {
    label: 'Classes and tutors',
    description: 'A class, a tutor, or how lessons are going.',
    requesterChoosable: true,
  },
  technical: {
    label: 'Using the app',
    description: 'Signing in, live sessions, files or something not working.',
    requesterChoosable: true,
  },
  tutor_pay: {
    label: 'Tutor pay',
    description: 'Your pay, payouts and payout details.',
    requesterChoosable: true,
    audience: 'tutors',
  },
  class_request: {
    label: 'Class request',
    description: 'A request for a new class, made from the dashboard.',
    requesterChoosable: false,
  },
  confidential: {
    label: 'Confidential',
    description:
      'A concern about a member of staff or a child’s safety. Seen only by the people the academy trusts with it.',
    requesterChoosable: true,
  },
};

/** Categories an organization can send to a team (ADR-036 §9): all but Confidential. */
export const SUPPORT_ROUTABLE_CATEGORIES = SUPPORT_REQUEST_CATEGORIES.filter(
  (category): category is Exclude<SupportRequestCategory, 'confidential'> =>
    category !== 'confidential',
);

export const SUPPORT_REQUESTER_CATEGORIES = SUPPORT_REQUEST_CATEGORIES.filter(
  (category) => SUPPORT_CATEGORY_DETAILS[category].requesterChoosable,
);

/**
 * The topics someone may choose for their own question, by their profile kind: tutors
 * (`educator`) see every requester topic, everyone else those not just for tutors.
 */
export function supportTopicsFor(profileKind: string | null): SupportRequestCategory[] {
  return SUPPORT_REQUESTER_CATEGORIES.filter(
    (category) =>
      SUPPORT_CATEGORY_DETAILS[category].audience !== 'tutors' ||
      profileKind === 'educator',
  );
}

/** A reply within this many days of resolving reopens a request; later, a new one starts. */
export const SUPPORT_REOPEN_DAYS = 14;

/** Requests without a first response for this long are overdue. */
export const SUPPORT_FIRST_RESPONSE_TARGET_HOURS = 24;

export const SUPPORT_NOTE_MAX_LENGTH = 4000;

/**
 * Unassigned and Mine hold requests that aren't resolved; All open adds those assigned to
 * others; Waiting is everyone's requests waiting on the requester.
 */
export const SUPPORT_QUEUE_VIEWS = [
  'unassigned',
  'mine',
  'families',
  'open',
  'waiting',
  'resolved',
] as const;
export type SupportQueueView = (typeof SUPPORT_QUEUE_VIEWS)[number];

export const SUPPORT_QUEUE_VIEW_LABELS: Record<SupportQueueView, string> = {
  unassigned: 'Unassigned',
  mine: 'Mine',
  families: 'My families',
  open: 'All open',
  waiting: 'Waiting',
  resolved: 'Resolved',
};

export function isSupportRequestStatus(value: unknown): value is SupportRequestStatus {
  return (SUPPORT_REQUEST_STATUSES as readonly unknown[]).includes(value);
}

export function isSupportRequestCategory(
  value: unknown,
): value is SupportRequestCategory {
  return (SUPPORT_REQUEST_CATEGORIES as readonly unknown[]).includes(value);
}

export function isSupportRequestPriority(
  value: unknown,
): value is SupportRequestPriority {
  return (SUPPORT_REQUEST_PRIORITIES as readonly unknown[]).includes(value);
}

export function isSupportQueueView(value: unknown): value is SupportQueueView {
  return (SUPPORT_QUEUE_VIEWS as readonly unknown[]).includes(value);
}

/** The views to offer. **My families** only for someone who has some, or is already on it. */
export function shownSupportQueueViews(
  queue: Pick<SupportQueueResponse, 'hasFamilies'> | null,
  current: SupportQueueView,
): SupportQueueView[] {
  return SUPPORT_QUEUE_VIEWS.filter(
    (view) => view !== 'families' || current === 'families' || queue?.hasFamilies,
  );
}

/** Whether a request without a first response has passed its target. */
export function isSupportRequestOverdue(
  request: Pick<SupportRequestVM, 'status' | 'createdAt' | 'firstResponseAt'>,
  now: Date = new Date(),
): boolean {
  if (request.status === 'resolved' || request.firstResponseAt) return false;
  const age = now.getTime() - new Date(request.createdAt).getTime();
  return age > SUPPORT_FIRST_RESPONSE_TARGET_HOURS * 60 * 60 * 1000;
}

export type SupportPersonVM = {
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
};

/** One request in the staff queue. */
export type SupportRequestVM = {
  id: string;
  channelId: string;
  /** The thread the request lives in; null for a class request, which is its whole channel. */
  threadRootMessageId: string | null;
  /** The thread's id, for linking to it (`?thread=`); null until someone replies. */
  threadId: string | null;
  status: SupportRequestStatus;
  category: SupportRequestCategory;
  priority: SupportRequestPriority;
  requester: SupportPersonVM;
  assignee: SupportPersonVM | null;
  /** The start of the question, when the reader may see it. */
  snippet: string | null;
  createdAt: string;
  firstResponseAt: string | null;
  lastRequesterMessageAt: string | null;
  lastStaffMessageAt: string | null;
  resolvedAt: string | null;
  continuedFromRequestId: string | null;
  /** The reader follows it. */
  following: boolean;
};

/** `GET /support/requests` */
export type SupportQueueResponse = {
  requests: SupportRequestVM[];
  counts: Record<SupportQueueView, number>;
  /** Whether the reader looks after any family, so **My families** is worth showing. */
  hasFamilies: boolean;
};

export type SupportRequestEventKind =
  | 'created'
  | 'continued'
  | 'status'
  | 'assigned'
  | 'category'
  | 'priority'
  | 'note';

export type SupportRequestEventVM = {
  id: string;
  kind: SupportRequestEventKind;
  /** Null when the system acted. */
  actor: SupportPersonVM | null;
  fromValue: string | null;
  toValue: string | null;
  createdAt: string;
};

export type SupportRequestNoteVM = {
  id: string;
  author: SupportPersonVM | null;
  body: string;
  createdAt: string;
};

/** `GET /support/requests/:id`: staff only. */
export type SupportRequestDetailVM = SupportRequestVM & {
  events: SupportRequestEventVM[];
  notes: SupportRequestNoteVM[];
  followers: SupportPersonVM[];
  /**
   * Whether the reader may still open it. False only in the answer to a change that moved it
   * to a topic kept to a team they are not on: they see it this once, then it is the team's.
   */
  openToYou: boolean;
};

/** `PATCH /support/requests/:id`: any of these. */
export type SupportRequestUpdatePayload = {
  orgId: string;
  assigneeProfileId?: string | null;
  category?: SupportRequestCategory;
  priority?: SupportRequestPriority;
  status?: 'open' | 'resolved';
};

/** `GET /support/staff`: who a request can be assigned to. */
export type SupportStaffVM = SupportPersonVM & {
  /** May handle confidential requests. */
  confidential: boolean;
};

/** One of the reader's own requests (`GET /support/my-requests`). */
export type MySupportRequestVM = {
  id: string;
  channelId: string;
  threadRootMessageId: string | null;
  threadId: string | null;
  status: SupportRequestStatus;
  category: SupportRequestCategory;
  snippet: string | null;
  createdAt: string;
  resolvedAt: string | null;
  /**
   * The topics the requester may move it to, with its own first when staff gave it one
   * they couldn't choose (ADR-036 §9).
   */
  topics: SupportRequestCategory[];
};
