import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { ForbiddenException } from '@nestjs/common';
import { ActivityFeedQueryService } from '@iconicedu/api/modules/activity-feed/activity-feed-query.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(async () => ({})),
}));

const createSupabaseSessionClientMock = jest.mocked(createSupabaseSessionClient);
const createSupabaseServiceClientMock = jest.mocked(createSupabaseServiceClient);

function makeQuery<T>(rows: T[]) {
  const query = {
    select: jest.fn(() => query),
    eq: jest.fn(() => query),
    is: jest.fn(() => query),
    in: jest.fn(() => query),
    order: jest.fn(() => query),
    returns: jest.fn(async () => ({ data: rows, error: null })),
  };
  return query;
}

function makeAdminAuditQuery<T>(rows: T[]) {
  const query = {
    select: jest.fn(() => query),
    eq: jest.fn(() => query),
    is: jest.fn(() => query),
    order: jest.fn(() => query),
    limit: jest.fn(() => query),
    maybeSingle: jest.fn(async () => ({ data: rows[0] ?? null, error: null })),
    returns: jest.fn(async () => ({ data: rows, error: null })),
  };
  return query;
}

describe('ActivityFeedQueryService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  /** A feed row with the fields the mapper reads. */
  const feedRow = (overrides: Record<string, unknown>) => ({
    org_id: 'org-1',
    recipient_profile_id: 'profile-1',
    kind: 'leaf',
    tab_key: 'classes',
    audience: { scope: { kind: 'global' }, visibility: 'public' },
    verb: 'class.created',
    actor_profile_id: null,
    refs: {},
    content: { headline: { primary: 'Item' } },
    is_read: false,
    ...overrides,
  });
  const serveFeed = (input: {
    items: unknown[];
    profiles?: unknown[];
    presence?: unknown[];
    completions?: unknown[];
    signed?: Array<{ path: string; signedUrl: string }>;
  }) => {
    const queries = {
      items: makeQuery(input.items),
      profiles: makeQuery(input.profiles ?? []),
      presence: makeQuery(input.presence ?? []),
      completions: makeQuery(input.completions ?? []),
    };
    const sessionFrom = jest.fn((table: string) => {
      if (table === 'activity_feed_items') return queries.items;
      if (table === 'profiles') return queries.profiles;
      if (table === 'profile_presence') return queries.presence;
      throw new Error(`Unexpected table ${table}`);
    });
    const createSignedUrls = jest.fn(async () => ({
      data: input.signed ?? [],
      error: null,
    }));
    const serviceFrom = jest.fn((table: string) => {
      if (table === 'class_session_completions') return queries.completions;
      throw new Error(`Unexpected service table ${table}`);
    });
    createSupabaseSessionClientMock.mockReturnValue({ from: sessionFrom } as never);
    createSupabaseServiceClientMock.mockReturnValue({
      from: serviceFrom,
      storage: { from: jest.fn(() => ({ createSignedUrls })) },
    } as never);
    return { queries, createSignedUrls };
  };

  it('hydrates completions into batch completion checks by occurrence', async () => {
    serveFeed({
      items: [
        feedRow({
          id: 'batch',
          occurred_at: '2026-03-03T12:00:00.000Z',
          created_at: '2026-03-03T12:00:00.000Z',
          updated_at: '2026-03-03T12:00:00.000Z',
          verb: 'session.completion_check.batch.sent',
          metadata: {
            sessions: [
              { scheduleId: 'schedule-1', occurrenceStart: '2026-03-03T11:00:00.000Z' },
              { scheduleId: 'schedule-1', occurrenceStart: '2026-03-04T11:00:00.000Z' },
            ],
          },
        }),
      ],
      completions: [
        {
          id: 'completion-1',
          org_id: 'org-1',
          schedule_id: 'schedule-1',
          occurrence_key: '2026-03-04T11:00:00+00:00',
          profile_id: 'profile-1',
          role: 'guardian',
          status: 'confirmed',
        },
      ],
    });

    const feed = await new ActivityFeedQueryService().fetchFeed(
      't',
      'org-1',
      'profile-1',
    );
    const sessions = (
      feed.sections[0]?.items[0]?.metadata as { sessions: Array<Record<string, unknown>> }
    ).sessions;
    expect(sessions[0]?.sessionCompletion).toBeUndefined();
    expect(sessions[1]?.sessionCompletion).toMatchObject({
      scheduleId: 'schedule-1',
      occurrenceKey: '2026-03-04T11:00:00.000Z',
      status: 'confirmed',
    });
  });

  it('counts unread items per tab and splits sections by day', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-11T12:00:00.000Z'));
    const at = (iso: string) => ({ occurred_at: iso, created_at: iso, updated_at: iso });
    serveFeed({
      items: [
        feedRow({ id: 'today', ...at('2026-03-11T09:00:00.000Z') }),
        feedRow({ id: 'yesterday', ...at('2026-03-10T09:00:00.000Z'), is_read: true }),
        feedRow({
          id: 'week',
          ...at('2026-03-08T09:00:00.000Z'),
          tab_key: 'payment',
          is_read: true,
        }),
        feedRow({ id: 'earlier', ...at('2026-02-20T09:00:00.000Z') }),
      ],
    });

    const feed = await new ActivityFeedQueryService().fetchFeed(
      't',
      'org-1',
      'profile-1',
    );
    jest.useRealTimers();

    expect(feed.sections.map((section) => section.label)).toEqual([
      'Today',
      'Yesterday',
      'This week',
      'Earlier',
    ]);
    expect(feed.tabs).toEqual([
      { key: 'all', label: 'All', badgeCount: 2 },
      { key: 'classes', label: 'Classes', badgeCount: 2 },
      { key: 'payment', label: 'Payment', badgeCount: 0 },
      { key: 'system', label: 'System', badgeCount: 0 },
    ]);
    expect(feed.unreadCount).toBe(2);
  });

  it('gives each actor their account, signed avatar, bio, place and presence', async () => {
    const { queries, createSignedUrls } = serveFeed({
      items: [
        feedRow({
          id: 'item',
          occurred_at: '2026-03-03T12:00:00.000Z',
          created_at: '2026-03-03T12:00:00.000Z',
          updated_at: '2026-03-03T12:00:00.000Z',
          actor_profile_id: 'actor-1',
        }),
      ],
      profiles: [
        {
          id: 'actor-1',
          account_id: 'account-1',
          display_name: 'Ms Tia',
          first_name: null,
          last_name: null,
          avatar_url: 'org-1/actor-1/photo.jpg',
          avatar_source: 'upload',
          avatar_seed: 'seed',
          kind: 'educator',
          timezone: 'UTC',
          ui_theme_key: 'teal',
          bio: 'Maths tutor',
          country_code: 'US',
          country_name: 'United States',
          region: 'New York',
        },
      ],
      presence: [
        {
          profile_id: 'actor-1',
          live_status: 'in_class',
          display_status: 'online',
          last_seen_at: new Date().toISOString(),
          deleted_at: null,
        },
      ],
      signed: [{ path: 'org-1/actor-1/photo.jpg', signedUrl: 'https://signed/photo' }],
    });

    const feed = await new ActivityFeedQueryService().fetchFeed(
      't',
      'org-1',
      'profile-1',
    );
    const actor = feed.sections[0]?.items[0]?.refs.actor;

    expect(createSignedUrls).toHaveBeenCalledWith(['org-1/actor-1/photo.jpg'], 3600);
    expect(queries.presence.in).toHaveBeenCalledWith('profile_id', ['actor-1']);
    expect(actor).toMatchObject({
      ids: { id: 'actor-1', accountId: 'account-1' },
      profile: {
        displayName: 'Ms Tia',
        avatar: { source: 'url', url: 'https://signed/photo' },
        bio: 'Maths tutor',
      },
      presence: { displayStatus: 'online' },
      location: { countryCode: 'US', region: 'New York', city: null, postalCode: null },
    });
  });

  it('leads an icon item with its actor, and keeps an explicit avatar list', async () => {
    const stamp = {
      occurred_at: '2026-03-03T12:00:00.000Z',
      created_at: '2026-03-03T12:00:00.000Z',
      updated_at: '2026-03-03T12:00:00.000Z',
    };
    const explicit = {
      kind: 'avatars',
      avatars: [{ name: 'Group', avatar: { source: 'seed', seed: 'g' } }],
      overflowCount: 2,
    };
    serveFeed({
      items: [
        feedRow({
          id: 'icon',
          ...stamp,
          actor_profile_id: 'actor-1',
          content: {
            headline: { primary: 'A' },
            leading: { kind: 'icon', icon: 'bell' },
          },
        }),
        feedRow({
          id: 'explicit',
          ...stamp,
          actor_profile_id: 'actor-1',
          content: { headline: { primary: 'B' }, leading: explicit },
        }),
        feedRow({
          id: 'no-actor',
          ...stamp,
          content: {
            headline: { primary: 'C' },
            leading: { kind: 'icon', icon: 'bell' },
          },
        }),
      ],
      profiles: [
        {
          id: 'actor-1',
          account_id: 'account-1',
          display_name: 'Ms Tia',
          avatar_url: null,
          avatar_source: 'seed',
          avatar_seed: 'seed-1',
          kind: 'educator',
          ui_theme_key: 'teal',
        },
      ],
    });

    const feed = await new ActivityFeedQueryService().fetchFeed(
      't',
      'org-1',
      'profile-1',
    );
    const byId = new Map(
      feed.sections
        .flatMap((section) => section.items)
        .map((item) => [item.ids.id, item]),
    );

    expect(byId.get('icon')?.content.leading).toEqual({
      kind: 'avatars',
      avatars: [
        {
          accountId: 'account-1',
          name: 'Ms Tia',
          avatar: { source: 'seed', seed: 'seed-1' },
          profileId: 'actor-1',
          themeKey: 'teal',
        },
      ],
      overflowCount: 0,
    });
    expect(byId.get('explicit')?.content.leading).toEqual(explicit);
    expect(byId.get('no-actor')?.content.leading).toEqual({ kind: 'icon', icon: 'bell' });
  });

  it('hydrates saved ratings from session completions onto feedback requests', async () => {
    const activityRows = [
      {
        id: 'activity-1',
        org_id: 'org-1',
        recipient_profile_id: 'profile-1',
        source_event_id: 'event-1',
        kind: 'notification',
        occurred_at: '2026-05-05T12:00:00.000Z',
        created_at: '2026-05-05T12:00:00.000Z',
        tab_key: 'classes',
        audience: { scope: { kind: 'global' }, visibility: 'public' },
        verb: 'session.feedback_request.sent',
        actor_profile_id: null,
        refs: {},
        content: {
          headline: { primary: 'Share feedback for Algebra I' },
          summary: 'Tell us how the session went',
        },
        summary: 'Tell us how the session went',
        preview: null,
        action_button: null,
        expanded_content: null,
        importance: 'normal',
        is_read: false,
        read_at: null,
        dedupe_key: 'feedback-1',
        metadata: {
          sourceEventId: 'event-1',
          scheduleId: 'schedule-1',
          occurrenceStart: '2026-05-05T11:00:00.000Z',
          learningSpaceId: 'space-1',
          channelId: 'channel-1',
          feedbackUiEnabled: true,
        },
        updated_at: '2026-05-05T12:00:00.000Z',
        deleted_at: null,
      },
    ];
    const completionRows = [
      {
        id: 'completion-1',
        org_id: 'org-1',
        schedule_id: 'schedule-1',
        occurrence_key: '2026-05-05T11:00:00+00:00',
        profile_id: 'profile-1',
        role: 'guardian',
        status: 'confirmed',
        dispute_category: null,
        dispute_reason: null,
        reschedule_requested: false,
        rating: 4,
        rating_comment: 'Helpful pacing',
        channel_id: 'channel-1',
        learning_space_id: 'space-1',
        session_title: 'Algebra I',
        session_end_at: '2026-05-05T12:00:00.000Z',
        notified_at: '2026-05-05T12:00:00.000Z',
        confirmed_at: '2026-05-05T12:05:00.000Z',
        disputed_at: null,
        rated_at: '2026-05-05T12:10:00.000Z',
        resolved_at: '2026-05-05T12:05:00.000Z',
        expires_at: '2026-05-08T12:00:00.000Z',
      },
    ];
    const activityQuery = makeQuery(activityRows);
    const completionQuery = makeQuery(completionRows);
    const sessionFrom = jest.fn((table: string) => {
      if (table === 'activity_feed_items') return activityQuery;
      throw new Error(`Unexpected table ${table}`);
    });
    const serviceFrom = jest.fn((table: string) => {
      if (table === 'class_session_completions') return completionQuery;
      throw new Error(`Unexpected service table ${table}`);
    });
    createSupabaseSessionClientMock.mockReturnValue({ from: sessionFrom } as never);
    createSupabaseServiceClientMock.mockReturnValue({ from: serviceFrom } as never);

    const service = new ActivityFeedQueryService();
    const feed = await service.fetchFeed('token-1', 'org-1', 'profile-1');

    expect(completionQuery.in).toHaveBeenCalledWith('schedule_id', ['schedule-1']);
    expect(feed.sections[0]?.items[0]).toMatchObject({
      kind: 'leaf',
      verb: 'session.feedback_request.sent',
      metadata: {
        sessionCompletion: {
          id: 'completion-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-05-05T11:00:00.000Z',
          profileId: 'profile-1',
          status: 'confirmed',
          learningSpaceId: 'space-1',
          channelId: 'channel-1',
          rating: 4,
          ratingComment: 'Helpful pacing',
          ratedAt: '2026-05-05T12:10:00.000Z',
        },
      },
    });
  });

  it('hydrates session completions onto completion check activity items', async () => {
    const activityRows = [
      {
        id: 'activity-1',
        org_id: 'org-1',
        recipient_profile_id: 'profile-1',
        source_event_id: 'event-1',
        kind: 'notification',
        occurred_at: '2026-05-05T12:00:00.000Z',
        created_at: '2026-05-05T12:00:00.000Z',
        tab_key: 'classes',
        audience: { scope: { kind: 'global' }, visibility: 'public' },
        verb: 'session.completion_check.sent',
        actor_profile_id: null,
        refs: {},
        content: {
          headline: { primary: 'Did Algebra I happen?' },
          summary: 'Confirm whether the class took place',
        },
        summary: 'Confirm whether the class took place',
        preview: null,
        action_button: null,
        expanded_content: null,
        importance: 'normal',
        is_read: false,
        read_at: null,
        dedupe_key: 'completion-1',
        metadata: {
          sourceEventId: 'event-1',
          scheduleId: 'schedule-1',
          occurrenceStart: '2026-05-05T11:00:00.000Z',
          learningSpaceId: 'space-1',
          channelId: 'channel-1',
          completionCheckUiEnabled: true,
        },
        updated_at: '2026-05-05T12:00:00.000Z',
        deleted_at: null,
      },
    ];
    const completionRows = [
      {
        id: 'completion-1',
        org_id: 'org-1',
        schedule_id: 'schedule-1',
        occurrence_key: '2026-05-05T11:00:00+00:00',
        profile_id: 'profile-1',
        role: 'guardian',
        status: 'disputed',
        dispute_category: 'teacher_absent',
        dispute_reason: 'Teacher did not join',
        reschedule_requested: true,
        rating: null,
        rating_comment: null,
        channel_id: 'channel-1',
        learning_space_id: 'space-1',
        session_title: 'Algebra I',
        session_end_at: '2026-05-05T12:00:00.000Z',
        notified_at: '2026-05-05T12:00:00.000Z',
        confirmed_at: null,
        disputed_at: '2026-05-05T12:10:00.000Z',
        rated_at: null,
        resolved_at: '2026-05-05T12:10:00.000Z',
        expires_at: '2026-05-08T12:00:00.000Z',
      },
    ];
    const activityQuery = makeQuery(activityRows);
    const completionQuery = makeQuery(completionRows);
    const sessionFrom = jest.fn((table: string) => {
      if (table === 'activity_feed_items') return activityQuery;
      throw new Error(`Unexpected session table ${table}`);
    });
    const serviceFrom = jest.fn((table: string) => {
      if (table === 'class_session_completions') return completionQuery;
      throw new Error(`Unexpected service table ${table}`);
    });
    createSupabaseSessionClientMock.mockReturnValue({ from: sessionFrom } as never);
    createSupabaseServiceClientMock.mockReturnValue({ from: serviceFrom } as never);

    const service = new ActivityFeedQueryService();
    const feed = await service.fetchFeed('token-1', 'org-1', 'profile-1');

    expect(completionQuery.in).toHaveBeenCalledWith('schedule_id', ['schedule-1']);
    expect(feed.sections[0]?.items[0]).toMatchObject({
      kind: 'leaf',
      verb: 'session.completion_check.sent',
      metadata: {
        sessionCompletion: {
          id: 'completion-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-05-05T11:00:00.000Z',
          profileId: 'profile-1',
          role: 'guardian',
          status: 'disputed',
          disputeCategory: 'teacher_absent',
          disputeReason: 'Teacher did not join',
          rescheduleRequested: true,
          disputedAt: '2026-05-05T12:10:00.000Z',
        },
      },
    });
  });

  it('lets a role with job activity fetch the admin activity feed audit', async () => {
    const activityQuery = makeAdminAuditQuery([]);
    const from = jest.fn((table: string) => {
      if (table === 'activity_feed_items') return activityQuery;
      throw new Error(`Unexpected table ${table}`);
    });
    createSupabaseServiceClientMock.mockReturnValue({ from } as never);

    const service = new ActivityFeedQueryService();
    const audit = await service.fetchAdminActivityFeedAudit('auth-user-1', 'org-1');

    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-user-1',
      'org-1',
      'activity.view',
    );
    expect(audit).toMatchObject({
      totalCount: 0,
      unreadCount: 0,
      pipelineJobCount: 0,
      reminderJobCount: 0,
      verbSummaries: [],
      items: [],
    });
  });

  it('refuses the admin activity feed audit without job activity', async () => {
    jest.mocked(requireOrgPermission).mockRejectedValueOnce(new ForbiddenException());
    createSupabaseServiceClientMock.mockReturnValue({ from: jest.fn() } as never);

    await expect(
      new ActivityFeedQueryService().fetchAdminActivityFeedAudit('auth-user-1', 'org-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fetches unread badge count for the authenticated account in an org', async () => {
    const accountQuery = makeAdminAuditQuery([{ id: 'account-1' }]);
    const readStateQuery = makeAdminAuditQuery([
      { unread_count: 3 },
      { unread_count: 2 },
      { unread_count: -1 },
      { unread_count: null },
    ]);
    const from = jest.fn((table: string) => {
      if (table === 'accounts') return accountQuery;
      if (table === 'channel_read_state') return readStateQuery;
      throw new Error(`Unexpected table ${table}`);
    });
    createSupabaseServiceClientMock.mockReturnValue({ from } as never);

    const service = new ActivityFeedQueryService();
    const result = await service.fetchUnreadBadgeCount('auth-user-1', 'org-1');

    expect(accountQuery.eq).toHaveBeenCalledWith('auth_user_id', 'auth-user-1');
    expect(accountQuery.eq).toHaveBeenCalledWith('org_id', 'org-1');
    expect(readStateQuery.eq).toHaveBeenCalledWith('account_id', 'account-1');
    expect(result).toEqual({ unreadCount: 5 });
  });
});
