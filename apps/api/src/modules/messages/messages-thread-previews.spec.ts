import type { ThreadVM } from '@iconicedu/shared-types';
import {
  MAX_MESSAGES_BY_IDS,
  MAX_THREAD_PREVIEW_SIZE,
  MessagesService,
  groupThreadPreviewRows,
  normalizeThreadPreviewSize,
} from '@iconicedu/api/modules/messages/messages.service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

type Row = ReturnType<typeof row>;

function row(
  id: string,
  createdAt: string,
  extra: Partial<{
    thread_parent_id: string | null;
    thread_id: string | null;
    visibility_type: string;
    visibility_user_ids: string[] | null;
  }> = {},
) {
  return {
    id,
    org_id: 'org-1',
    channel_id: 'channel-1',
    sender_profile_id: 'profile-1',
    visibility_type: 'all',
    visibility_user_ids: null as string[] | null,
    type: 'text',
    created_at: createdAt,
    updated_at: createdAt,
    thread_parent_id: null as string | null,
    thread_id: null as string | null,
    is_edited: false,
    edited_at: null,
    sender: {
      id: 'profile-1',
      display_name: 'Sender',
      first_name: null,
      last_name: null,
      avatar_url: null,
      avatar_seed: 'seed',
      kind: 'educator',
      timezone: null,
      ui_theme_key: null,
    },
    ...extra,
  };
}

function thread(id: string, parentId: string, messageCount = 3): ThreadVM {
  return {
    ids: { id, orgId: 'org-1' },
    parent: { messageId: parentId },
    stats: { messageCount, lastReplyAt: '2025-01-09T00:00:00Z' },
    participants: [],
  };
}

/** A thenable PostgREST-style chain that records calls and resolves to `data`. */
function chain(data: unknown[]) {
  const calls: Array<[string, unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'in', 'is', 'lt', 'order', 'limit']) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve({ data, error: null }).then(resolve);
  return { builder, calls };
}

function makeService(input: { parents: Row[]; previews?: Row[]; threads?: ThreadVM[] }) {
  const parentQuery = chain(input.parents);
  const previewQuery = chain(input.previews ?? []);
  const rpc = jest.fn(() => previewQuery.builder);
  (createSupabaseSessionClient as jest.Mock).mockReturnValue({
    from: jest.fn(() => parentQuery.builder),
    rpc,
  });

  const service = new MessagesService();
  const internals = service as unknown as {
    loadPayloads: (token: string, rows: Row[]) => Promise<Map<string, unknown>>;
    loadReactions: (token: string, ids: string[]) => Promise<Map<string, unknown>>;
    loadThreads: (token: string, ids: string[]) => Promise<Map<string, ThreadVM>>;
  };
  const loadPayloads = jest
    .spyOn(internals, 'loadPayloads')
    .mockImplementation(
      async (_token, rows) =>
        new Map(rows.map((item) => [item.id, { text: `text ${item.id}` }])),
    );
  const loadReactions = jest
    .spyOn(internals, 'loadReactions')
    .mockResolvedValue(new Map());
  jest
    .spyOn(internals, 'loadThreads')
    .mockResolvedValue(
      new Map((input.threads ?? []).map((item) => [item.parent.messageId, item])),
    );

  return { service, rpc, loadPayloads, loadReactions, parentQuery };
}

const baseInput = {
  accessToken: 'token',
  orgId: 'org-1',
  channelId: 'channel-1',
  // An empty profile skips the restricted-reviewer flag lookup.
  profileId: '',
  accountId: 'acc-1',
};

describe('normalizeThreadPreviewSize', () => {
  it('treats missing, zero and invalid sizes as no preview and clamps the rest', () => {
    expect(normalizeThreadPreviewSize(undefined)).toBeUndefined();
    expect(normalizeThreadPreviewSize(0)).toBeUndefined();
    expect(normalizeThreadPreviewSize(Number.NaN)).toBeUndefined();
    expect(normalizeThreadPreviewSize(2.7)).toBe(2);
    expect(normalizeThreadPreviewSize(50)).toBe(MAX_THREAD_PREVIEW_SIZE);
  });
});

describe('groupThreadPreviewRows', () => {
  it('keeps the newest replies per parent, oldest first', () => {
    const grouped = groupThreadPreviewRows({
      rows: [
        row('r1', '2025-01-01T00:00:00Z', { thread_parent_id: 'p1' }),
        row('r3', '2025-01-03T00:00:00Z', { thread_parent_id: 'p1' }),
        row('r2', '2025-01-02T00:00:00Z', { thread_parent_id: 'p1' }),
      ],
      parentIds: ['p1'],
      threadsByParent: new Map(),
      previewSize: 2,
    });

    expect(grouped.get('p1')?.map((item) => item.id)).toEqual(['r2', 'r3']);
  });

  it('finds the parent through the thread when a reply has no thread_parent_id', () => {
    const grouped = groupThreadPreviewRows({
      rows: [row('r1', '2025-01-01T00:00:00Z', { thread_id: 't1' })],
      parentIds: ['p1'],
      threadsByParent: new Map([['p1', thread('t1', 'p1')]]),
      previewSize: 2,
    });

    expect(grouped.get('p1')?.map((item) => item.id)).toEqual(['r1']);
  });

  it('ignores duplicates, parents returned as replies, and replies of other parents', () => {
    const grouped = groupThreadPreviewRows({
      rows: [
        row('r1', '2025-01-01T00:00:00Z', { thread_parent_id: 'p1' }),
        row('r1', '2025-01-01T00:00:00Z', { thread_parent_id: 'p1' }),
        row('p1', '2025-01-01T00:00:00Z', { thread_parent_id: 'p1' }),
        row('x1', '2025-01-01T00:00:00Z', { thread_parent_id: 'other' }),
      ],
      parentIds: ['p1'],
      threadsByParent: new Map(),
      previewSize: 2,
    });

    expect([...grouped.keys()]).toEqual(['p1']);
    expect(grouped.get('p1')?.map((item) => item.id)).toEqual(['r1']);
  });
});

describe('MessagesService.getChannelMessages thread previews', () => {
  it('embeds previews from one RPC and loads payloads and reactions once for the page', async () => {
    const { service, rpc, loadPayloads, loadReactions } = makeService({
      // The parent query returns newest first.
      parents: [row('p2', '2025-01-02T00:00:00Z'), row('p1', '2025-01-01T00:00:00Z')],
      previews: [
        row('r1', '2025-01-03T00:00:00Z', { thread_parent_id: 'p1' }),
        row('r2', '2025-01-04T00:00:00Z', { thread_parent_id: 'p1' }),
        row('r3', '2025-01-05T00:00:00Z', { thread_parent_id: 'p1' }),
      ],
      threads: [thread('t1', 'p1')],
    });

    const messages = await service.getChannelMessages({ ...baseInput, threadPreview: 2 });

    expect(messages.map((message) => message.ids.id)).toEqual(['p1', 'p2']);
    expect(
      messages[0]?.social?.thread?.previewReplies?.map((reply) => reply.ids.id),
    ).toEqual(['r2', 'r3']);
    expect(messages[1]?.social?.thread).toBeUndefined();

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_message_thread_previews', {
      p_org_id: 'org-1',
      p_channel_id: 'channel-1',
      p_parent_message_ids: ['p1', 'p2'],
      p_per_parent: 5,
    });
    expect(loadPayloads).toHaveBeenCalledTimes(1);
    expect(loadReactions).toHaveBeenCalledTimes(1);
    expect(loadReactions.mock.calls[0]?.[1]).toEqual(['p1', 'p2', 'r2', 'r3']);
  });

  it('drops preview replies the viewer is not in the audience for', async () => {
    const { service } = makeService({
      parents: [row('p1', '2025-01-01T00:00:00Z')],
      previews: [
        row('r1', '2025-01-02T00:00:00Z', { thread_parent_id: 'p1' }),
        row('hidden', '2025-01-03T00:00:00Z', {
          thread_parent_id: 'p1',
          visibility_type: 'specific-users',
          visibility_user_ids: ['someone-else'],
        }),
      ],
      threads: [thread('t1', 'p1')],
    });

    const messages = await service.getChannelMessages({
      ...baseInput,
      profileId: '',
      threadPreview: 2,
    });

    expect(
      messages[0]?.social?.thread?.previewReplies?.map((reply) => reply.ids.id),
    ).toEqual(['r1']);
  });

  it('skips the preview RPC when no preview is requested', async () => {
    const { service, rpc } = makeService({
      parents: [row('p1', '2025-01-01T00:00:00Z')],
      threads: [thread('t1', 'p1')],
    });

    const messages = await service.getChannelMessages(baseInput);

    expect(rpc).not.toHaveBeenCalled();
    expect(messages[0]?.social?.thread?.previewReplies).toBeUndefined();
  });
});

describe('MessagesService.getMessagesByIds', () => {
  it('returns messages in the requested order, scoped to the channel', async () => {
    const { service, parentQuery } = makeService({
      parents: [row('m1', '2025-01-01T00:00:00Z'), row('m2', '2025-01-02T00:00:00Z')],
    });

    const messages = await service.getMessagesByIds({
      ...baseInput,
      messageIds: ['m2', 'missing', 'm1', 'm2'],
    });

    expect(messages.map((message) => message.ids.id)).toEqual(['m2', 'm1']);
    expect(parentQuery.calls).toContainEqual(['eq', ['channel_id', 'channel-1']]);
    expect(parentQuery.calls).toContainEqual(['in', ['id', ['m2', 'missing', 'm1']]]);
  });

  it('caps how many ids one request may ask for', async () => {
    const { service, parentQuery } = makeService({ parents: [] });

    await service.getMessagesByIds({
      ...baseInput,
      messageIds: Array.from({ length: MAX_MESSAGES_BY_IDS + 10 }, (_, i) => `m${i}`),
    });

    const inCall = parentQuery.calls.find(([name]) => name === 'in');
    expect((inCall?.[1][1] as string[]).length).toBe(MAX_MESSAGES_BY_IDS);
  });

  it('does not embed previews without a channel scope', async () => {
    const { service, rpc } = makeService({
      parents: [row('m1', '2025-01-01T00:00:00Z')],
      threads: [thread('t1', 'm1')],
    });

    await service.getMessagesByIds({
      ...baseInput,
      channelId: undefined,
      messageIds: ['m1'],
      threadPreview: 2,
    });

    expect(rpc).not.toHaveBeenCalled();
  });
});
