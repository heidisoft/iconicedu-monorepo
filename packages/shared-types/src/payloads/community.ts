/**
 * Community channels (ADR-028 §10): adults of one organization, who agreed to its rules.
 * Staff with `community.moderate` run them.
 */
import type { ChannelAudienceKind } from './conversation-access';

/** The kinds of people a community may be for. Never students. */
export const COMMUNITY_AUDIENCE_KINDS = [
  'guardian',
  'educator',
  'staff',
] as const satisfies readonly ChannelAudienceKind[];

/** `community_rules_version()` in the database is the same number; change them together. */
export const COMMUNITY_RULES_VERSION = 1;

export const COMMUNITY_RULES: readonly string[] = [
  'This is for adults. Don’t let a child post from your account; you are responsible for what it says.',
  'Never share a child’s full name, photo, school or address, whether or not they are yours.',
  'Keep contact details out. Arrange lessons and payments through the academy.',
  'Be kind. No insults, threats, advertising or recruiting.',
  'The academy’s moderators can read everything here, and may hold, remove or answer posts.',
];

export const COMMUNITY_APPROVAL_POSTS_DEFAULT = 3;
export const COMMUNITY_APPROVAL_POSTS_OPTIONS = [0, 1, 3, 5, 10] as const;
export const COMMUNITY_SLOW_MODE_OPTIONS = [
  { seconds: 0, label: 'Off' },
  { seconds: 30, label: '30 seconds' },
  { seconds: 60, label: '1 minute' },
  { seconds: 300, label: '5 minutes' },
  { seconds: 900, label: '15 minutes' },
  { seconds: 3600, label: '1 hour' },
] as const;

/** How a community is run, set with the channel. */
export type CommunitySettingsVM = {
  /** Seconds one person waits between posts; 0 is off. */
  slowModeSeconds: number;
  /** How many of someone's first posts a moderator approves. */
  approvalPosts: number;
};

// ─── Held posts ───

export const POST_HOLD_REASONS = ['new_member', 'contact_details', 'link'] as const;
export type PostHoldReason = (typeof POST_HOLD_REASONS)[number];

export const POST_HOLD_REASON_LABELS: Record<PostHoldReason, string> = {
  new_member: 'One of their first posts',
  contact_details: 'May have contact details',
  link: 'Has a link',
};

/** What the author reads when their post waits for a moderator. */
export const POST_HELD_MESSAGE =
  'A moderator will look at your post before others see it. We’ll tell you when it’s up.';

// Repeats are bounded so a long post can't make these backtrack.
const EMAIL =
  /[\w.+-]{1,64}\s{0,3}(?:@|\(at\)|\[at\]|\sat\s)\s{0,3}[\w-]{1,63}\s{0,3}(?:\.|\(dot\)|\[dot\]|\sdot\s)\s{0,3}[a-z]{2,24}/i;
/** Eight or more digits, however they are spaced. */
const PHONE = /(?:\d[\s().-]{0,3}){8,}/;
const CALENDAR_DATE =
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/g;
const CONTACT_APP =
  /\b(?:whats\s?app|telegram|we\s?chat|viber|snap\s?chat|instagram|insta|messenger|skype|signal me)\b/i;
const LINK =
  /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|org|net|edu|io|co|biz|app|dev|link|ly|gg|uk|ca|au|lk)\b|\b(?:t|wa)\.me\b/i;

/**
 * Why the words of a post need a look first. It only holds a post for a person to read,
 * so it errs towards holding.
 */
export function contentHoldReasons(text: string): PostHoldReason[] {
  const undated = text.replace(CALENDAR_DATE, ' ');
  const reasons: PostHoldReason[] = [];
  if (EMAIL.test(text) || PHONE.test(undated) || CONTACT_APP.test(text)) {
    reasons.push('contact_details');
  }
  if (LINK.test(text)) reasons.push('link');
  return reasons;
}

export type HeldPostVM = {
  id: string;
  channelId: string;
  channelTopic: string;
  authorProfileId: string;
  authorName: string;
  authorKind: string;
  /** The message it replies to, shortened; null for a new question. */
  replyingTo: string | null;
  isReply: boolean;
  content: string;
  reasons: PostHoldReason[];
  createdAt: string;
};

export const HELD_POST_RESPONSE_MAX_LENGTH = 500;
export type HeldPostDecision =
  | { decision: 'approve' }
  /** Sent back with a word on why; the author can post again. */
  | { decision: 'return'; response: string };

/** The author's own waiting posts. */
export type MyHeldPostVM = Pick<
  HeldPostVM,
  'id' | 'channelId' | 'channelTopic' | 'content' | 'createdAt'
>;

// ─── Blocking ───

export type BlockedMemberVM = {
  profileId: string;
  displayName: string;
  blockedAt: string;
};

// ─── Published answers ───

export type PublicationConsent = 'pending' | 'agreed' | 'declined' | 'withdrawn';

export const PUBLICATION_TITLE_MIN = 5;
export const PUBLICATION_TITLE_MAX = 150;
export const PUBLICATION_BODY_MAX = 5000;
export const PUBLICATION_MAX_ITEMS = 21;

/** A thread a moderator is about to publish, with suggested wording. */
export type PublicationDraftVM = {
  rootMessageId: string;
  channelTopic: string;
  items: Array<{
    messageId: string;
    authorName: string;
    authorKind: string;
    /** The message with full names shortened to first names. */
    body: string;
    /** What has to be taken out before it can be published. */
    problems: PostHoldReason[];
  }>;
};

export type PublicationCreatePayload = {
  orgId: string;
  rootMessageId: string;
  title: string;
  /** The question first, then the replies in order. */
  items: Array<{ messageId: string; body: string }>;
};

export type PublicationVM = {
  id: string;
  title: string;
  slug: string;
  channelTopic: string;
  createdAt: string;
  status: 'published' | 'withdrawn';
  /** Whether signed-out visitors can see it now. */
  isLive: boolean;
  items: Array<{ authorName: string; isQuestion: boolean; consent: PublicationConsent }>;
};

/** A page waiting for, or using, the reader's own words. */
export type PublicationRequestVM = {
  publicationId: string;
  title: string;
  slug: string;
  isLive: boolean;
  consent: PublicationConsent;
  /** Exactly what would be public. */
  bodies: string[];
  authorName: string;
};

/** What a signed-out visitor gets. */
export type CommunityPageVM = {
  slug: string;
  title: string;
  orgName: string;
  orgSlug: string;
  publishedAt: string;
  items: Array<{ authorName: string; authorKind: string; body: string }>;
};

// ─── How it is going ───

export type CommunityMeasuresVM = {
  channelId: string;
  topic: string;
  members: number;
  questions: number;
  /** Questions at least a day old, and how many of those had a reply within a day. */
  dueQuestions: number;
  answeredInADay: number;
  held: number;
  waiting: number;
  medianMinutesToDecide: number | null;
  reports: number;
  /** Null for people who may not know of confidential reports. */
  childSafetyReports: number | null;
};

export type CommunityOverviewResponse = {
  heldPosts: HeldPostVM[];
  publications: PublicationVM[];
  measures: CommunityMeasuresVM[];
  /** Names of everyone whose role lets them moderate. */
  moderators: string[];
};

/** The person's own side: rules, waiting posts, pages and who they blocked. */
export type MyCommunityResponse = {
  hasAgreed: boolean;
  heldPosts: MyHeldPostVM[];
  publicationRequests: PublicationRequestVM[];
  blocked: BlockedMemberVM[];
};
