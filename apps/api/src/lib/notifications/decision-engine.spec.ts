import { buildNotificationDecision } from './decision-engine';
import { resolveEffectivePreference } from './resolve-effective-preference';

jest.mock('@iconicedu/api/lib/notifications/resolve-effective-preference', () => ({
  resolveEffectivePreference: jest.fn(async () => ({
    source: 'org_default',
    muted: false,
    channels: ['push'],
    scopeKind: 'org',
    scopeId: 'org-1',
  })),
}));

type FilterMap = Record<string, unknown>;

function createSupabaseMock(options: {
  channelLastReadAt?: string | null;
  threadLastReadAt?: string | null;
}) {
  const channelReadFilters: FilterMap[] = [];

  return {
    channelReadFilters,
    client: {
      from(table: string) {
        const filters: FilterMap = {};
        const chain = {
          select() {
            return chain;
          },
          eq(column: string, value: unknown) {
            filters[column] = value;
            return chain;
          },
          is(column: string, value: unknown) {
            filters[column] = value;
            return chain;
          },
          maybeSingle() {
            if (table === 'profiles') {
              return Promise.resolve({
                data: { account_id: 'account-1' },
                error: null,
              });
            }

            if (table === 'profile_presence') {
              return Promise.resolve({
                data: {
                  live_status: 'offline',
                  last_seen_at: '2026-04-21T11:00:00.000Z',
                },
                error: null,
              });
            }

            if (table === 'channel_read_state') {
              channelReadFilters.push({ ...filters });
              const lastReadAt =
                typeof filters['thread_id'] === 'string'
                  ? (options.threadLastReadAt ?? null)
                  : (options.channelLastReadAt ?? null);

              return Promise.resolve({
                data: lastReadAt ? { last_read_at: lastReadAt } : null,
                error: null,
              });
            }

            return Promise.resolve({ data: null, error: null });
          },
        };

        return chain;
      },
    },
  };
}

describe('buildNotificationDecision', () => {
  const resolveEffectivePreferenceMock = jest.mocked(resolveEffectivePreference);

  beforeEach(() => {
    resolveEffectivePreferenceMock.mockClear();
  });

  it.each([
    'session.feedback_request.sent',
    'session.completion_check.sent',
    'session.completion_check.batch.sent',
  ])('blocks push for %s even when saved preferences enable it', async (eventType) => {
    const { client } = createSupabaseMock({});
    const event = {
      id: 'event-1',
      org_id: 'org-1',
      event_type: eventType,
      occurred_at: '2026-04-21T11:59:30.000Z',
      payload: {},
      scope: { kind: 'learning_space', learningSpaceId: 'space-1' },
    };
    const pushOnly = await buildNotificationDecision({
      supabase: client as never,
      event: event as never,
      recipientProfileId: 'profile-1',
    });
    expect(pushOnly.deliveryChannels).toEqual([]);
    expect(pushOnly.shouldWriteInbox).toBe(true);

    resolveEffectivePreferenceMock.mockResolvedValueOnce({
      source: 'global_preference',
      muted: false,
      channels: ['push', 'email'],
      scopeKind: 'learning_space',
      scopeId: 'space-1',
    });
    const withEmail = await buildNotificationDecision({
      supabase: client as never,
      event: event as never,
      recipientProfileId: 'profile-1',
    });
    expect(withEmail.deliveryChannels).toEqual(['email']);
    expect(withEmail.shouldWriteInbox).toBe(true);
  });

  it('always emails a mandatory billing notice, even when billing is muted', async () => {
    const { client } = createSupabaseMock({});
    const event = {
      id: 'event-1',
      org_id: 'org-1',
      event_type: 'billing.payment.failed',
      occurred_at: '2026-04-21T11:59:30.000Z',
      payload: {},
      scope: { kind: 'user', userId: 'profile-1' },
    };
    resolveEffectivePreferenceMock.mockResolvedValueOnce({
      source: 'global_preference',
      muted: true,
      channels: [],
      scopeKind: 'org',
      scopeId: 'org-1',
    });
    const muted = await buildNotificationDecision({
      supabase: client as never,
      event: event as never,
      recipientProfileId: 'profile-1',
    });
    expect(muted.deliveryChannels).toEqual(['email']);
    expect(muted.reasonCodes).toContain('mandatory_channel');
    expect(muted.prefKey).toBe('billing');
    // Not presence-aware: being online does not hold a bill back.
    expect(muted.deliveryTiming).toBe('immediate');

    const pushToo = await buildNotificationDecision({
      supabase: client as never,
      event: event as never,
      recipientProfileId: 'profile-1',
    });
    expect(pushToo.deliveryChannels).toEqual(['push', 'email']);
  });

  it('lets a guardian mute an optional billing reminder entirely', async () => {
    const { client } = createSupabaseMock({});
    resolveEffectivePreferenceMock.mockResolvedValueOnce({
      source: 'global_preference',
      muted: true,
      channels: [],
      scopeKind: 'org',
      scopeId: 'org-1',
    });
    const result = await buildNotificationDecision({
      supabase: client as never,
      event: {
        id: 'event-1',
        org_id: 'org-1',
        event_type: 'billing.payment.due_soon',
        occurred_at: '2026-04-21T11:59:30.000Z',
        payload: {},
        scope: { kind: 'user', userId: 'profile-1' },
      } as never,
      recipientProfileId: 'profile-1',
    });
    expect(result.deliveryChannels).toEqual([]);
    expect(result.shouldWriteInbox).toBe(true);
  });

  it('suppresses a non-mention event when the conversation is set to mentions-only', async () => {
    const { client } = createSupabaseMock({});
    resolveEffectivePreferenceMock.mockResolvedValueOnce({
      source: 'scoped_preference',
      muted: false,
      mentionsOnly: true,
      channels: ['push'],
      scopeKind: 'channel',
      scopeId: 'chan-1',
    });

    const result = await buildNotificationDecision({
      supabase: client as never,
      event: {
        id: 'event-1',
        org_id: 'org-1',
        event_type: 'message.posted',
        occurred_at: '2026-04-21T11:59:30.000Z',
        payload: {},
        scope: { kind: 'channel', channelId: 'chan-1' },
      } as never,
      recipientProfileId: 'profile-1',
    });

    expect(result.deliveryChannels).toEqual([]);
  });

  it('still delivers a mention event when the conversation is set to mentions-only', async () => {
    const { client } = createSupabaseMock({});
    resolveEffectivePreferenceMock.mockResolvedValueOnce({
      source: 'scoped_preference',
      muted: false,
      mentionsOnly: true,
      channels: ['push'],
      scopeKind: 'channel',
      scopeId: 'chan-1',
    });

    const result = await buildNotificationDecision({
      supabase: client as never,
      event: {
        id: 'event-1',
        org_id: 'org-1',
        event_type: 'message.mentioned',
        occurred_at: '2026-04-21T11:59:30.000Z',
        payload: {},
        scope: { kind: 'channel', channelId: 'chan-1' },
      } as never,
      recipientProfileId: 'profile-1',
    });

    expect(result.deliveryChannels).toEqual(['push']);
  });

  describe('urgent announcements', () => {
    const post = (payload: Record<string, unknown>) => ({
      id: 'event-1',
      org_id: 'org-1',
      event_type: 'message.posted',
      occurred_at: '2026-04-21T11:59:30.000Z',
      payload,
      scope: { kind: 'channel', channelId: 'news' },
    });
    const decide = async (
      payload: Record<string, unknown>,
      preference: { muted?: boolean; mentionsOnly?: boolean; channels?: string[] },
    ) => {
      resolveEffectivePreferenceMock.mockResolvedValueOnce({
        source: 'scoped_preference',
        muted: preference.muted ?? false,
        mentionsOnly: preference.mentionsOnly ?? false,
        channels: (preference.channels ?? ['push']) as never,
        scopeKind: 'channel',
        scopeId: 'news',
      });
      return buildNotificationDecision({
        supabase: createSupabaseMock({}).client as never,
        event: post(payload) as never,
        recipientProfileId: 'profile-1',
      });
    };

    it('reaches someone who muted the channel', async () => {
      const result = await decide({ urgent: true }, { muted: true, channels: ['email'] });
      expect(result.deliveryChannels).toEqual(['email']);
      expect(result.reasonCodes).toContain('urgent_override');
    });

    it('reaches someone who asked for mentions only', async () => {
      const result = await decide({ urgent: true }, { mentionsOnly: true });
      expect(result.deliveryChannels).toEqual(['push']);
    });

    it('uses the usual channels when every one was turned off', async () => {
      const result = await decide({ urgent: true }, { muted: true, channels: [] });
      expect(result.deliveryChannels.length).toBeGreaterThan(0);
    });

    it('leaves an ordinary announcement muted, and an urgent one unremarked when not', async () => {
      expect((await decide({}, { muted: true })).deliveryChannels).toEqual([]);
      const unmuted = await decide({ urgent: true }, {});
      expect(unmuted.deliveryChannels).toEqual(['push']);
      expect(unmuted.reasonCodes).not.toContain('urgent_override');
    });
  });

  it('suppresses external delivery when the source event requests silent notifications', async () => {
    const { client } = createSupabaseMock({
      channelLastReadAt: null,
      threadLastReadAt: null,
    });

    const result = await buildNotificationDecision({
      supabase: client as never,
      event: {
        id: 'event-1',
        org_id: 'org-1',
        event_type: 'message.posted',
        occurred_at: '2026-04-21T11:59:30.000Z',
        payload: { suppressNotifications: true },
        scope: { kind: 'learning_space', learningSpaceId: 'space-1' },
      } as never,
      recipientProfileId: 'profile-1',
    });

    expect(result.deliveryChannels).toEqual([]);
    expect(result.reasonCodes).toEqual(['source_suppressed']);
    expect(resolveEffectivePreferenceMock).not.toHaveBeenCalled();
  });

  it('queries thread-level read state for thread reply events', async () => {
    const { client, channelReadFilters } = createSupabaseMock({
      channelLastReadAt: '2026-04-21T11:59:00.000Z',
      threadLastReadAt: '2026-04-21T11:59:59.000Z',
    });

    const result = await buildNotificationDecision({
      supabase: client as never,
      event: {
        id: 'event-1',
        org_id: 'org-1',
        event_type: 'message.thread_reply.posted',
        occurred_at: '2026-04-21T11:59:30.000Z',
        payload: { mentionedProfileId: null, threadId: 'thread-1' },
        scope: { kind: 'channel', channelId: 'channel-1' },
      } as never,
      recipientProfileId: 'profile-1',
    });

    expect(channelReadFilters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ thread_id: null }),
        expect.objectContaining({ thread_id: 'thread-1' }),
      ]),
    );
    expect(result.deliveryTiming).toBe('delayed');
    expect(result.reasonCodes).toContain('channel_recently_read');
    expect(resolveEffectivePreferenceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultChannels: ['push'],
        prefKey: 'message.thread_reply.posted',
      }),
    );
  });

  it('uses the freshest of channel and thread read state timestamps', async () => {
    const { client } = createSupabaseMock({
      channelLastReadAt: '2026-04-21T11:59:50.000Z',
      threadLastReadAt: '2026-04-21T11:59:20.000Z',
    });

    const result = await buildNotificationDecision({
      supabase: client as never,
      event: {
        id: 'event-1',
        org_id: 'org-1',
        event_type: 'message.thread_reply.posted',
        occurred_at: '2026-04-21T11:59:30.000Z',
        payload: { threadId: 'thread-1' },
        scope: { kind: 'channel', channelId: 'channel-1' },
      } as never,
      recipientProfileId: 'profile-1',
    });

    expect(result.deliveryTiming).toBe('delayed');
    expect(result.reasonCodes).toContain('channel_recently_read');
  });

  it('uses immediate push defaults for message posts', async () => {
    const { client } = createSupabaseMock({
      channelLastReadAt: null,
      threadLastReadAt: null,
    });

    const result = await buildNotificationDecision({
      supabase: client as never,
      event: {
        id: 'event-1',
        org_id: 'org-1',
        event_type: 'message.posted',
        occurred_at: '2026-04-21T11:59:30.000Z',
        payload: { channelId: 'channel-1' },
        scope: { kind: 'channel', channelId: 'channel-1' },
      } as never,
      recipientProfileId: 'profile-1',
    });

    expect(result.policy).toMatchObject({
      prefKey: 'message.posted',
      critical: false,
      defaultDelaySeconds: 0,
    });
    expect(result.deliveryTiming).toBe('immediate');
    expect(resolveEffectivePreferenceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultChannels: ['push'],
        prefKey: 'message.posted',
      }),
    );
  });
});
