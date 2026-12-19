import type { ActivityEventRow, ProfileRow } from '@iconicedu/shared-types';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { projectActivityEvents } from '@iconicedu/api/lib/activity-feed/projector/project-activity-events';

function makeProfile(input: {
  id: string;
  account_id: string;
  kind: string;
  display_name: string;
}) {
  return {
    org_id: 'org-1',
    avatar_source: 'generated',
    created_at: '2026-05-05T00:00:00.000Z',
    updated_at: '2026-05-05T00:00:00.000Z',
    ...input,
  } as ProfileRow;
}

function makeEvent(): ActivityEventRow {
  return {
    id: 'event-1',
    org_id: 'org-1',
    event_type: 'message.posted',
    occurred_at: '2026-05-05T12:00:00.000Z',
    source_kind: 'system',
    actor_profile_id: null,
    scope: { kind: 'global' },
    object_ref: null,
    target_ref: null,
    payload: {
      title: 'Algebra I',
      senderName: 'Ms. Chen',
      content: 'Class starts in 30 minutes',
      channelId: 'channel-1',
      channelRouteKind: 'space',
      members: [
        {
          profileId: 'teacher-1',
          role: 'educator',
          displayName: 'Ms. Chen',
        },
        {
          profileId: 'student-1',
          role: 'child',
          displayName: 'Priya',
        },
      ],
    },
    audience_rules: [{ kind: 'users_only', userIds: ['guardian-1', 'teacher-1'] }],
    dedupe_key: 'message.posted:message-1',
    projection_status: 'pending',
    projection_attempts: 0,
    created_at: '2026-05-05T12:00:00.000Z',
    updated_at: '2026-05-05T12:00:00.000Z',
  };
}

function makeSupabase(event: ActivityEventRow, failSecondWrite = false) {
  const teacher = makeProfile({
    id: 'teacher-1',
    account_id: 'account-teacher-1',
    kind: 'educator',
    display_name: 'Ms. Chen',
  });
  const student = makeProfile({
    id: 'student-1',
    account_id: 'account-student-1',
    kind: 'child',
    display_name: 'Priya',
  });
  const guardian = makeProfile({
    id: 'guardian-1',
    account_id: 'account-guardian-1',
    kind: 'guardian',
    display_name: 'Anika Rao',
  });
  const profiles = [teacher, student, guardian];
  const upsertedRows: Record<string, unknown>[] = [];
  const writtenRecipients = new Set<unknown>();

  const supabase = {
    rpc: jest.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === 'upsert_activity_feed_projection') {
        const row = args.p_row as Record<string, unknown>;
        upsertedRows.push(row);
        if (failSecondWrite && upsertedRows.length === 2) {
          return { data: null, error: { message: 'temporary database failure' } };
        }
        const unchanged = writtenRecipients.has(row.recipient_profile_id);
        writtenRecipients.add(row.recipient_profile_id);
        return {
          data: [
            {
              item_id: `item-${upsertedRows.length}`,
              write_action: unchanged ? 'unchanged' : 'inserted',
            },
          ],
          error: null,
        };
      }
      return { data: { id: 'job-1' }, error: null };
    }),
    from: jest.fn((table: string) => {
      const filters = new Map<string, unknown>();
      let upsertRow: Record<string, unknown> | null = null;
      const query = {
        select: jest.fn(() => query),
        update: jest.fn(() => query),
        upsert: jest.fn((row: Record<string, unknown>) => {
          upsertRow = row;
          return query;
        }),
        single: jest.fn(async () => ({
          data: { id: upsertRow?.id ?? 'item-1' },
          error: null,
        })),
        eq: jest.fn((column: string, value: unknown) => {
          filters.set(column, value);
          return query;
        }),
        in: jest.fn((column: string, value: unknown) => {
          filters.set(column, value);
          return query;
        }),
        is: jest.fn(() => query),
        lt: jest.fn(() => query),
        order: jest.fn(() => query),
        limit: jest.fn(() => query),
        returns: jest.fn(async () => {
          if (table === 'activity_events') {
            return { data: [event], error: null };
          }
          if (table === 'profiles') {
            const idFilter = filters.get('id');
            const accountFilter = filters.get('account_id');
            if (Array.isArray(idFilter)) {
              return {
                data: profiles.filter((profile) => idFilter.includes(profile.id)),
                error: null,
              };
            }
            if (Array.isArray(accountFilter)) {
              return {
                data: profiles.filter((profile) =>
                  accountFilter.includes(profile.account_id),
                ),
                error: null,
              };
            }
            return { data: profiles, error: null };
          }
          if (table === 'learning_space_participants') {
            return { data: [], error: null };
          }
          if (table === 'family_links') {
            return {
              data: [
                {
                  guardian_account_id: 'account-guardian-1',
                  child_account_id: 'account-student-1',
                },
              ],
              error: null,
            };
          }
          if (table === 'user_roles') {
            return { data: [], error: null };
          }
          return { data: [], error: null };
        }),
      };
      return query;
    }),
  } as unknown as SupabaseServiceClient;

  return { supabase, upsertedRows };
}

describe('projectActivityEvents context rendering', () => {
  it('skips an already projected event without rewriting recipients', async () => {
    const { supabase, upsertedRows } = makeSupabase({
      ...makeEvent(),
      projection_status: 'projected',
    });
    const result = await projectActivityEvents(supabase, {
      eventIds: ['event-1'],
      limit: 1,
    });
    expect(result).toMatchObject({
      eventsLoaded: 1,
      eventsProjected: 0,
      eventsFailed: 0,
    });
    expect(upsertedRows).toHaveLength(0);
  });

  it('reports exhausted projection attempts as a failure', async () => {
    const { supabase, upsertedRows } = makeSupabase({
      ...makeEvent(),
      projection_status: 'failed',
      projection_attempts: 10,
    });
    const result = await projectActivityEvents(supabase, {
      eventIds: ['event-1'],
      limit: 1,
    });
    expect(result).toMatchObject({ eventsFailed: 1 });
    expect(upsertedRows).toHaveLength(0);
  });
  it('counts completed writes when a later recipient fails', async () => {
    const { supabase } = makeSupabase(makeEvent(), true);
    const result = await projectActivityEvents(supabase, {
      eventIds: ['event-1'],
      limit: 1,
    });
    expect(result).toMatchObject({
      eventsProjected: 0,
      eventsFailed: 1,
      recipientRowsAttempted: 2,
      inserted: 1,
    });
    const retry = await projectActivityEvents(supabase, {
      eventIds: ['event-1'],
      limit: 1,
    });
    expect(retry).toMatchObject({
      eventsProjected: 1,
      eventsFailed: 0,
      recipientRowsAttempted: 2,
      inserted: 1,
      unchanged: 1,
    });
  });
  it('renders different context for different recipients from one event', async () => {
    const { supabase, upsertedRows } = makeSupabase(makeEvent());

    await projectActivityEvents(supabase, { eventIds: ['event-1'], limit: 1 });

    expect(upsertedRows).toHaveLength(2);
    const guardianRow = upsertedRows.find(
      (row) => row.recipient_profile_id === 'guardian-1',
    );
    const teacherRow = upsertedRows.find(
      (row) => row.recipient_profile_id === 'teacher-1',
    );

    expect((guardianRow?.content as Record<string, unknown>).summary).toBe(
      'Class starts in 30 minutes',
    );
    expect((teacherRow?.content as Record<string, unknown>).summary).toBe(
      'Class starts in 30 minutes',
    );
    expect(
      (
        (guardianRow?.content as Record<string, unknown>).headline as Record<
          string,
          unknown
        >
      ).secondary,
    ).toBe('sent a message in Algebra I for Priya with Ms. Chen');
    expect(
      (
        (teacherRow?.content as Record<string, unknown>).headline as Record<
          string,
          unknown
        >
      ).secondary,
    ).toBe('sent a message in Algebra I with Priya');
  });

  it('truncates projected summary and preview text to 150 characters', async () => {
    const event = makeEvent();
    event.payload = {
      ...(event.payload as Record<string, unknown>),
      content: Array.from({ length: 220 }, (_, index) => String(index % 10)).join(''),
    };
    const { supabase, upsertedRows } = makeSupabase(event);

    await projectActivityEvents(supabase, { eventIds: ['event-1'], limit: 1 });

    const row = upsertedRows.find(
      (upsertedRow) => upsertedRow.recipient_profile_id === 'guardian-1',
    );
    const content = row?.content as
      | { summary?: string; preview?: { text?: string } }
      | undefined;

    expect(typeof row?.summary).toBe('string');
    expect((row!.summary as string).length).toBeLessThanOrEqual(150);
    expect(content?.summary?.length).toBeLessThanOrEqual(150);
    expect(content?.preview?.text?.length).toBeLessThanOrEqual(150);
    expect(row!.summary).toMatch(/\.\.\.$/);
  });
});
