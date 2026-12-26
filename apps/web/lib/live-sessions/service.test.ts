import { beforeEach, describe, expect, it, vi } from 'vitest';

import { processLiveSessionProviderWebhook } from '@iconicedu/web/lib/live-sessions/service';
import {
  createFakeSupabase,
  type FakeSupabase,
} from '@iconicedu/web/lib/testing/fake-supabase';

/**
 * Characterization of the live-session provider webhook (ADR-038 phase 2),
 * written before it moves to apps/api: it pins what the tables look like after
 * each kind of provider event, so the moved code can be held to the same result.
 */
let events: Array<Record<string, unknown>> = [];
vi.mock('@iconicedu/live-sessions-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/live-sessions-core')>()),
  getLiveSessionProvider: () => ({ normalizeWebhook: async () => events }),
}));

const process = (db: FakeSupabase) =>
  processLiveSessionProviderWebhook({
    supabase: db as never,
    provider: 'daily',
    headers: new Headers(),
    body: '{}',
  });

const session = (overrides: Record<string, unknown> = {}) => ({
  id: 'session-1',
  org_id: 'org-1',
  channel_id: 'channel-1',
  provider: 'daily',
  provider_session_id: 'room-1',
  session_scope_key: 'occurrence:1',
  status: 'starting',
  started_by_profile_id: 'tutor',
  join_path: '/live/session-1',
  started_at: '2026-03-02T10:00:00.000Z',
  ended_at: null,
  report_status: 'pending',
  deleted_at: null,
  ...overrides,
});

const event = (
  eventType: string,
  occurredAt: string,
  extra: Record<string, unknown> = {},
) => ({
  provider: 'daily',
  providerSessionId: 'room-1',
  eventType,
  occurredAt,
  payload: { source: 'test' },
  ...extra,
});

describe('processLiveSessionProviderWebhook', () => {
  beforeEach(() => {
    events = [];
  });

  it('ignores events for a room it does not know, but still counts them', async () => {
    const db = createFakeSupabase({ channel_live_sessions: [session()] });
    events = [
      event('session_started', '2026-03-02T10:00:00.000Z', {
        providerSessionId: 'other',
      }),
    ];

    await expect(process(db)).resolves.toEqual({ processed: 1 });
    expect(db.tables.channel_live_session_participant_events ?? []).toEqual([]);
    expect(db.tables.channel_live_sessions[0]?.status).toBe('starting');
  });

  it('records each event and marks the session live when it starts', async () => {
    const db = createFakeSupabase({ channel_live_sessions: [session()] });
    events = [
      event('session_started', '2026-03-02T10:01:00.000Z', { providerEventId: 'evt-1' }),
    ];

    await process(db);

    expect(db.tables.channel_live_sessions[0]).toMatchObject({
      status: 'live',
      started_at: '2026-03-02T10:00:00.000Z',
      report_status: 'pending',
    });
    expect(db.tables.channel_live_session_participant_events).toEqual([
      expect.objectContaining({
        org_id: 'org-1',
        live_session_id: 'session-1',
        channel_id: 'channel-1',
        event_type: 'session_started',
        source: 'provider_webhook',
        provider_event_id: 'evt-1',
        normalized_event_version: 'v1',
      }),
    ]);
  });

  it('marks a generated report stale when the session starts again', async () => {
    const db = createFakeSupabase({
      channel_live_sessions: [session({ report_status: 'generated' })],
    });
    events = [event('session_started', '2026-03-02T10:01:00.000Z')];

    await process(db);

    expect(db.tables.channel_live_sessions[0]?.report_status).toBe('stale');
  });

  it('tracks a participant joining, rejoining and leaving, and adds up their time', async () => {
    const db = createFakeSupabase({
      channel_live_sessions: [session({ status: 'live' })],
    });
    events = [
      event('participant_joined', '2026-03-02T10:05:00.000Z', {
        profileId: 'kid',
        providerParticipantId: 'p-1',
      }),
      // A second "joined" while still in the room is not a new join.
      event('participant_joined', '2026-03-02T10:06:00.000Z', { profileId: 'kid' }),
      event('participant_left', '2026-03-02T10:16:00.000Z', { profileId: 'kid' }),
      event('participant_joined', '2026-03-02T10:20:00.000Z', { profileId: 'kid' }),
    ];

    await process(db);

    expect(db.tables.channel_live_session_participants).toEqual([
      expect.objectContaining({
        profile_id: 'kid',
        provider_participant_id: 'p-1',
        join_requested_at: '2026-03-02T10:05:00.000Z',
        first_joined_at: '2026-03-02T10:05:00.000Z',
        last_joined_at: '2026-03-02T10:20:00.000Z',
        last_left_at: '2026-03-02T10:16:00.000Z',
        join_count: 2,
        last_known_status: 'joined',
        // From the last join (10:06) to leaving (10:16).
        total_seconds: 600,
      }),
    ]);
    expect(db.tables.channel_live_session_participant_events).toHaveLength(4);
  });

  it('starts a participant who is first seen leaving with no joins', async () => {
    const db = createFakeSupabase({
      channel_live_sessions: [session({ status: 'live' })],
    });
    events = [
      event('participant_left', '2026-03-02T10:16:00.000Z', { profileId: 'kid' }),
    ];

    await process(db);

    expect(db.tables.channel_live_session_participants?.[0]).toMatchObject({
      join_count: 0,
      last_known_status: 'left',
      first_joined_at: null,
      last_left_at: '2026-03-02T10:16:00.000Z',
    });
  });

  it('marks a generated report stale when someone joins or leaves afterwards', async () => {
    const db = createFakeSupabase({
      channel_live_sessions: [session({ status: 'live', report_status: 'generated' })],
    });
    events = [
      event('participant_joined', '2026-03-02T10:05:00.000Z', { profileId: 'kid' }),
    ];

    await process(db);

    expect(db.tables.channel_live_sessions[0]?.report_status).toBe('stale');
  });

  it('ends the session, closes everyone still in the room and writes the report', async () => {
    const db = createFakeSupabase({
      channel_live_sessions: [session({ status: 'live' })],
      channel_live_session_expected_participants: [
        {
          org_id: 'org-1',
          live_session_id: 'session-1',
          profile_id: 'kid',
          deleted_at: null,
        },
        {
          org_id: 'org-1',
          live_session_id: 'session-1',
          profile_id: 'absent',
          deleted_at: null,
        },
      ],
      channel_live_session_participants: [
        {
          id: 'row-kid',
          org_id: 'org-1',
          live_session_id: 'session-1',
          channel_id: 'channel-1',
          profile_id: 'kid',
          join_count: 1,
          total_seconds: 0,
          first_joined_at: '2026-03-02T10:00:00.000Z',
          last_joined_at: '2026-03-02T10:00:00.000Z',
          last_known_status: 'joined',
          provider_metadata: {},
          deleted_at: null,
        },
      ],
    });
    events = [event('session_ended', '2026-03-02T11:00:00.000Z')];

    await process(db);

    expect(db.tables.channel_live_sessions[0]).toMatchObject({
      status: 'ended',
      ended_at: '2026-03-02T11:00:00.000Z',
      report_status: 'generated',
      expected_participant_count: 2,
      attendee_count: 1,
      no_show_count: 1,
      session_duration_seconds: 3600,
    });
    const byProfile = Object.fromEntries(
      db.tables.channel_live_session_participants.map((row) => [row.profile_id, row]),
    );
    expect(byProfile.kid).toMatchObject({
      last_known_status: 'left',
      last_left_at: '2026-03-02T11:00:00.000Z',
      total_seconds: 3600,
      attendance_status: 'full',
      expected_to_attend: true,
    });
    expect(byProfile.absent).toMatchObject({
      attendance_status: 'no_show',
      expected_to_attend: true,
    });
  });

  it('skips a provider event it has already recorded', async () => {
    const db = createFakeSupabase({
      channel_live_sessions: [session({ status: 'live' })],
    });
    db.failNextWrite('channel_live_session_participant_events', {
      message: 'duplicate key',
      code: '23505',
    });
    events = [
      event('participant_joined', '2026-03-02T10:05:00.000Z', {
        profileId: 'kid',
        providerEventId: 'evt-dup',
      }),
    ];

    await expect(process(db)).resolves.toEqual({ processed: 1 });
  });
});
