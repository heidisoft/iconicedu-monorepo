export type NotificationConfig = {
  /** Display label in the notification preferences UI */
  label: string;
  /**
   * Returns the Expo Router path to push when a notification is tapped.
   * `scopeKind` and `scopeId` come from the push payload (Gap 7 web enrichment).
   * When absent, returns the tab-level fallback route.
   */
  getRoute: (data: {
    scopeKind?: string;
    scopeId?: string;
    channelId?: string;
    threadId?: string | null;
    channelRouteKind?: string;
    activityFeedItemId?: string | null;
    /** The reply a thread-reply notification is about. */
    messageId?: string | null;
    /** True for thread-reply notifications, which open and highlight the reply. */
    threadReply?: boolean;
    /** Billing notices: `?family=…&items=…&classroom=…` for the Billing screen. */
    billingQuery?: string | null;
    /** Where the notice leads on the web; known in the inbox, not in a push. */
    actionHref?: string;
  }) => string;
};

const messageNotificationConfig: NotificationConfig = {
  label: 'New Messages',
  getRoute: ({
    scopeKind,
    scopeId,
    channelId,
    threadId,
    channelRouteKind,
    messageId,
    threadReply,
  }) => {
    const targetId = channelId ?? scopeId;
    if (!targetId) return '/(app)/(tabs)/messages';
    const base =
      channelRouteKind === 'dm' || scopeKind === 'dm'
        ? `/(app)/dm/${targetId}`
        : scopeKind === 'learning_space'
          ? `/(app)/spaces/${targetId}`
          : `/(app)/channel/${targetId}`;
    if (threadReply && threadId) {
      const params = new URLSearchParams({ focusThreadId: threadId });
      if (messageId) params.set('focusMessageId', messageId);
      return `${base}?${params.toString()}`;
    }
    return threadId ? `${base}?threadId=${threadId}` : base;
  },
};

const classNotificationConfig: NotificationConfig = {
  label: 'Class Updates',
  getRoute: ({ scopeKind, scopeId, channelId }) => {
    const targetId = channelId ?? (scopeKind === 'learning_space' ? scopeId : undefined);
    return targetId ? `/(app)/spaces/${targetId}` : '/(app)/(tabs)/inbox';
  },
};

const feedbackNotificationConfig: NotificationConfig = {
  label: 'Feedback Requests',
  getRoute: ({ activityFeedItemId }) =>
    activityFeedItemId
      ? `/(app)/(tabs)/inbox?activityId=${encodeURIComponent(activityFeedItemId)}`
      : '/(app)/(tabs)/inbox',
};

/** TASK-025: billing notices open Billing with the notice's items preselected. */
const billingNotificationConfig: NotificationConfig = {
  label: 'Billing',
  getRoute: ({ billingQuery }) => {
    // TASK-031: a tutor's earnings statement opens Earnings on its month.
    const query = new URLSearchParams(
      billingQuery?.startsWith('?') ? billingQuery.slice(1) : '',
    );
    const earningsMonth = query.get('earningsMonth');
    if (earningsMonth)
      return `/(app)/earnings?month=${encodeURIComponent(earningsMonth)}`;
    // A decision opens the tutor's rates or cancellation terms. Staff review
    // requests on the web, so theirs opens the notice itself.
    const tutorRate = query.get('tutorRate');
    if (tutorRate)
      return tutorRate === 'submitted'
        ? '/(app)/(tabs)/inbox'
        : '/(app)/teaching?tab=rates';
    // Staff review bills on the web too.
    if (query.has('billsToReview')) return '/(app)/(tabs)/inbox';
    const cancellationTerms = query.get('cancellationTerms');
    if (cancellationTerms)
      return cancellationTerms === 'submitted'
        ? '/(app)/(tabs)/inbox'
        : '/(app)/teaching?tab=cancellations';
    return billingQuery && billingQuery.startsWith('?')
      ? `/(app)/billing${billingQuery}`
      : '/(app)/billing';
  },
};

/** A community notice: the post that is up, or what is waiting for the person. */
const communityNotificationConfig: NotificationConfig = {
  label: 'Community',
  getRoute: ({ actionHref = '', channelId }) => {
    if (actionHref.endsWith('/community') && !actionHref.includes('/admin/')) {
      return '/(app)/community';
    }
    if (actionHref.includes('/c/') && channelId) return `/(app)/channel/${channelId}`;
    // Moderators decide on the web; a push opens the notice itself.
    return '/(app)/(tabs)/inbox';
  },
};

export const NOTIFICATION_REGISTRY: Record<string, NotificationConfig> = {
  billing: billingNotificationConfig,
  'community.notice': communityNotificationConfig,
  'message.posted': messageNotificationConfig,
  'message.mentioned': messageNotificationConfig,
  'message.thread_reply.posted': messageNotificationConfig,
  'file.uploaded': messageNotificationConfig,
  'image.uploaded': messageNotificationConfig,
  'audio.uploaded': messageNotificationConfig,
  'reaction.added': {
    label: 'Reactions',
    getRoute: ({ scopeKind, scopeId, channelId, channelRouteKind }) => {
      const targetId = channelId ?? scopeId;
      if (!targetId) return '/(app)/(tabs)/inbox';
      if (channelRouteKind === 'dm' || scopeKind === 'dm') {
        return `/(app)/dm/${targetId}`;
      }
      return scopeKind === 'learning_space'
        ? `/(app)/spaces/${targetId}`
        : `/(app)/channel/${targetId}`;
    },
  },
  'class.schedule.created': classNotificationConfig,
  'class.schedule.ended': classNotificationConfig,
  'class.session.rescheduled': classNotificationConfig,
  'class.session.canceled': classNotificationConfig,
  'session.reminder.sent': classNotificationConfig,
  'session.feedback_request.sent': feedbackNotificationConfig,
  'session.completion_check.sent': feedbackNotificationConfig,
  'session.completion_check.batch.sent': feedbackNotificationConfig,
  'session.completion.dispute_reported': feedbackNotificationConfig,
};

export const DEFAULT_NOTIFICATION_ROUTE = '/(app)/(tabs)/inbox';
