import { DEFAULT_NOTIFICATION_ROUTE, NOTIFICATION_REGISTRY } from './notification-config';

describe('NOTIFICATION_REGISTRY', () => {
  it('routes message.posted with a DM route kind to the DM screen', () => {
    const route = NOTIFICATION_REGISTRY['message.posted'].getRoute({
      channelId: 'channel-123',
      channelRouteKind: 'dm',
    });
    expect(route).toBe('/(app)/dm/channel-123');
  });

  it('routes message.posted with a DM scope to the DM screen', () => {
    const route = NOTIFICATION_REGISTRY['message.posted'].getRoute({
      scopeKind: 'dm',
      scopeId: 'channel-123',
    });
    expect(route).toBe('/(app)/dm/channel-123');
  });

  it('routes message.posted without a channelId to the Messages tab', () => {
    const route = NOTIFICATION_REGISTRY['message.posted'].getRoute({});
    expect(route).toBe('/(app)/(tabs)/messages');
  });

  it('routes message.posted to a channel screen', () => {
    const route = NOTIFICATION_REGISTRY['message.posted'].getRoute({
      scopeKind: 'channel',
      channelId: 'channel-456',
    });
    expect(route).toBe('/(app)/channel/channel-456');
  });

  it('routes a thread reply to the thread and the reply so it can be highlighted', () => {
    const route = NOTIFICATION_REGISTRY['message.thread_reply.posted'].getRoute({
      channelId: 'channel-1',
      channelRouteKind: 'dm',
      threadId: 'thread-1',
      messageId: 'reply-1',
      threadReply: true,
    });
    expect(route).toBe(
      '/(app)/dm/channel-1?focusThreadId=thread-1&focusMessageId=reply-1',
    );
  });

  it('focuses the thread even when the reply id is missing', () => {
    const route = NOTIFICATION_REGISTRY['message.thread_reply.posted'].getRoute({
      scopeKind: 'learning_space',
      channelId: 'space-1',
      threadId: 'thread-1',
      threadReply: true,
    });
    expect(route).toBe('/(app)/spaces/space-1?focusThreadId=thread-1');
  });

  it('routes message.thread_reply.posted with a thread query param', () => {
    const route = NOTIFICATION_REGISTRY['message.thread_reply.posted'].getRoute({
      scopeKind: 'learning_space',
      channelId: 'space-123',
      threadId: 'thread-1',
    });
    expect(route).toBe('/(app)/spaces/space-123?threadId=thread-1');
  });

  it.each(['message.mentioned', 'file.uploaded', 'image.uploaded', 'audio.uploaded'])(
    'routes %s like a message notification',
    (prefKey) => {
      const route = NOTIFICATION_REGISTRY[prefKey].getRoute({
        scopeKind: 'channel',
        channelId: 'channel-456',
      });
      expect(route).toBe('/(app)/channel/channel-456');
    },
  );

  it('routes reaction.added to the specific channel', () => {
    const route = NOTIFICATION_REGISTRY['reaction.added'].getRoute({
      scopeKind: 'channel',
      channelId: 'channel-789',
    });
    expect(route).toBe('/(app)/channel/channel-789');
  });

  it('routes reaction.added to the DM screen when the payload marks it as a DM', () => {
    const route = NOTIFICATION_REGISTRY['reaction.added'].getRoute({
      channelId: 'dm-123',
      channelRouteKind: 'dm',
    });
    expect(route).toBe('/(app)/dm/dm-123');
  });

  it.each([
    'class.session.rescheduled',
    'class.session.canceled',
    'session.reminder.sent',
  ])('routes %s to the class space', (prefKey) => {
    const route = NOTIFICATION_REGISTRY[prefKey].getRoute({
      scopeKind: 'learning_space',
      channelId: 'space-channel-123',
    });
    expect(route).toBe('/(app)/spaces/space-channel-123');
  });

  it('routes feedback requests to the specific inbox activity when present', () => {
    const route = NOTIFICATION_REGISTRY['session.feedback_request.sent'].getRoute({
      activityFeedItemId: 'feed item 123',
      scopeKind: 'learning_space',
      channelId: 'space-channel-123',
    });
    expect(route).toBe('/(app)/(tabs)/inbox?activityId=feed%20item%20123');
  });

  it('routes feedback requests to inbox when no activity id is present', () => {
    const route = NOTIFICATION_REGISTRY['session.feedback_request.sent'].getRoute({
      scopeKind: 'learning_space',
      channelId: 'space-channel-123',
    });
    expect(route).toBe('/(app)/(tabs)/inbox');
  });

  it('opens Billing with the notice items preselected (TASK-025)', () => {
    expect(
      NOTIFICATION_REGISTRY.billing.getRoute({
        billingQuery: '?family=f1&items=d1%2Cd2',
      }),
    ).toBe('/(app)/billing?family=f1&items=d1%2Cd2');
    expect(NOTIFICATION_REGISTRY.billing.getRoute({})).toBe('/(app)/billing');
  });

  it('opens Earnings on its month for a tutor earnings statement (TASK-031)', () => {
    expect(
      NOTIFICATION_REGISTRY.billing.getRoute({ billingQuery: '?earningsMonth=2026-11' }),
    ).toBe('/(app)/earnings?month=2026-11');
    expect(NOTIFICATION_REGISTRY.billing.getRoute({ billingQuery: '?family=f1' })).toBe(
      '/(app)/billing?family=f1',
    );
  });

  it('opens the tutor’s rates for a decision, and the inbox for a request staff review on the web', () => {
    const route = (tutorRate: string) =>
      NOTIFICATION_REGISTRY.billing.getRoute({ billingQuery: `?tutorRate=${tutorRate}` });
    expect(route('approved')).toBe('/(app)/teaching?tab=rates');
    expect(route('declined')).toBe('/(app)/teaching?tab=rates');
    expect(route('submitted')).toBe('/(app)/(tabs)/inbox');
  });

  it('opens the tutor’s cancellation terms for a decision, and the inbox for a request', () => {
    const route = (step: string) =>
      NOTIFICATION_REGISTRY.billing.getRoute({
        billingQuery: `?cancellationTerms=${step}`,
      });
    expect(route('approved')).toBe('/(app)/teaching?tab=cancellations');
    expect(route('declined')).toBe('/(app)/teaching?tab=cancellations');
    expect(route('submitted')).toBe('/(app)/(tabs)/inbox');
  });

  it('opens the notice itself for bills staff review on the web', () => {
    expect(
      NOTIFICATION_REGISTRY.billing.getRoute({ billingQuery: '?billsToReview=1' }),
    ).toBe('/(app)/(tabs)/inbox');
  });

  it('falls back to DEFAULT_NOTIFICATION_ROUTE for unknown prefKeys', () => {
    expect(DEFAULT_NOTIFICATION_ROUTE).toBe('/(app)/(tabs)/inbox');
  });
});

describe('community notices', () => {
  const route = (actionHref?: string) =>
    NOTIFICATION_REGISTRY['community.notice'].getRoute({ actionHref, channelId: 'c1' });

  it('opens the post that is up, or what is waiting for the person', () => {
    expect(route('/academy/c/c1')).toBe('/(app)/channel/c1');
    expect(route('/academy/community')).toBe('/(app)/community');
  });

  it('leaves deciding to the web, and opens the notice itself from a push', () => {
    expect(route('/academy/admin/community')).toBe('/(app)/(tabs)/inbox');
    expect(route()).toBe('/(app)/(tabs)/inbox');
  });
});
