import { ThreadsService } from './threads.service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

type Result = { data: unknown; error: { message: string } | null };

/** A chainable query stub that records every filter and resolves to `result`. */
function chain(result: Result) {
  const calls: Array<[string, unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'in', 'not', 'lte', 'update']) {
    builder[method] = jest.fn((...args: unknown[]) => {
      calls.push([method, args]);
      return builder;
    });
  }
  builder.maybeSingle = jest.fn(async () => result);
  builder.then = (resolve: (value: Result) => unknown) => resolve(result);
  return { builder, calls };
}

const input = {
  orgId: 'org-1',
  channelId: 'channel-1',
  threadId: 'thread-1',
  accountId: 'account-1',
  profileId: 'profile-1',
  lastReadMessageId: 'reply-2',
};

function setup(options: { activityError?: string } = {}) {
  const thread = chain({ data: { id: 'thread-1' }, error: null });
  const participant = chain({ data: { id: 'participant-1' }, error: null });
  const activity = chain({
    data: null,
    error: options.activityError ? { message: options.activityError } : null,
  });
  const message = chain({
    data: { id: 'reply-2', created_at: '2026-11-29T10:00:00.000Z' },
    error: null,
  });
  const sessionFrom = jest.fn((table: string) => {
    if (table === 'threads') return thread.builder;
    if (table === 'thread_participants') return participant.builder;
    if (table === 'activity_feed_items') return activity.builder;
    throw new Error(`unexpected table ${table}`);
  });
  const rpc = jest.fn(async () => ({ data: 0, error: null }));
  jest
    .mocked(createSupabaseSessionClient)
    .mockReturnValue({ from: sessionFrom } as unknown as ReturnType<
      typeof createSupabaseSessionClient
    >);
  jest.mocked(createSupabaseServiceClient).mockReturnValue({
    from: jest.fn(() => message.builder),
    rpc,
  } as unknown as ReturnType<typeof createSupabaseServiceClient>);
  return { activity, rpc };
}

beforeEach(() => jest.clearAllMocks());

it('marks the reader’s unread reply notifications for that thread read, up to the last read reply', async () => {
  const { activity, rpc } = setup();

  await expect(new ThreadsService().markRead('token', input)).resolves.toEqual({
    unreadCount: 0,
  });

  expect(rpc).toHaveBeenCalledWith(
    'recompute_unread_for_account_thread',
    expect.objectContaining({
      p_thread_id: 'thread-1',
      p_last_read_message_id: 'reply-2',
    }),
  );
  expect(activity.calls).toEqual(
    expect.arrayContaining([
      ['update', [expect.objectContaining({ is_read: true, updated_by: 'profile-1' })]],
      ['eq', ['org_id', 'org-1']],
      ['eq', ['recipient_profile_id', 'profile-1']],
      ['not', ['is_read', 'is', true]],
      ['in', ['verb', ['message.thread_reply.posted']]],
      ['eq', ['metadata->>threadId', 'thread-1']],
      ['lte', ['occurred_at', '2026-11-29T10:00:00.000Z']],
    ]),
  );
});

it('still completes the thread read when the notification update fails', async () => {
  setup({ activityError: 'permission denied' });

  await expect(new ThreadsService().markRead('token', input)).resolves.toEqual({
    unreadCount: 0,
  });
});
