import { randomUUID } from 'node:crypto';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { MessageRowsService } from './message-rows.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * Message rows behind web's message builders (ADR-038 phase 5f), against the local
 * database: the person's session reads them, so row-level security decides.
 */
describeLive('message rows (live)', () => {
  let world: LiveConversations;
  let tutor: Person, parent: Person, outsider: Person;
  let channelId: string;
  const first = randomUUID();
  const second = randomUUID();
  const third = randomUUID();
  const reply = randomUUID();
  const threadId = randomUUID();
  const service = new MessageRowsService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [tutor, parent, outsider] = await Promise.all([
      world.person('educator', { name: 'Rows Tutor' }),
      world.person('guardian', { name: 'Rows Parent' }),
      world.person('guardian', { name: 'Rows Outsider' }),
    ]);
    ({ channelId } = await world.classroom([tutor, parent]));
    const insert = async (table: string, values: unknown) => {
      const { error } = await world.service.from(table).insert(values as never);
      if (error) throw new Error(`${table}: ${error.message}`);
    };
    const message = (
      id: string,
      minute: number,
      extra: Record<string, unknown> = {},
    ) => ({
      id,
      org_id: world.orgId,
      channel_id: channelId,
      sender_profile_id: tutor.profileId,
      type: 'text',
      visibility_type: 'all',
      created_at: `2026-12-20T10:0${minute}:00Z`,
      ...extra,
    });
    await insert('messages', [message(first, 1), message(second, 2), message(third, 3)]);
    await insert('threads', {
      id: threadId,
      org_id: world.orgId,
      channel_id: channelId,
      parent_message_id: first,
    });
    await insert('messages', message(reply, 4, { thread_id: threadId }));
    await insert(
      'message_text',
      [first, second, third, reply].map((id) => ({
        message_id: id,
        org_id: world.orgId,
        payload: { text: `text of ${id}` },
      })),
    );
    await insert('message_reactions', {
      org_id: world.orgId,
      message_id: first,
      account_id: parent.accountId,
      emoji: '👍',
    });
    await insert('message_reaction_counts', {
      org_id: world.orgId,
      message_id: first,
      emoji: '👍',
      count: 1,
    });
    await insert('message_saves', {
      org_id: world.orgId,
      message_id: second,
      channel_id: channelId,
      profile_id: parent.profileId,
    });
    await insert('thread_participants', {
      org_id: world.orgId,
      thread_id: threadId,
      profile_id: tutor.profileId,
    });
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('gives a member a channel’s messages, oldest first, with payloads, reactions and saves', async () => {
    const rows = await service.list(parent.token, {
      orgId: world.orgId,
      channelId,
      profileId: parent.profileId,
    });

    expect(rows.messages.map((row) => row.id)).toEqual([first, second, third, reply]);
    expect(rows.payloads.find((row) => row.message_id === first)?.payload).toEqual({
      text: `text of ${first}`,
    });
    expect(rows.reactionCounts.map((row) => [row.message_id, row.count])).toEqual([
      [first, 1],
    ]);
    expect(rows.reactions.map((row) => row.account_id)).toEqual([parent.accountId]);
    expect(rows.reactionProfiles).toEqual([
      { id: parent.profileId, account_id: parent.accountId },
    ]);
    expect(rows.savedMessageIds).toEqual([second]);
    expect(rows.hasMore).toBe(false);
  });

  it('pages a channel from the newest, with a cursor to the older messages', async () => {
    const page = await service.list(parent.token, {
      orgId: world.orgId,
      channelId,
      limit: 2,
    });
    expect(page.messages.map((row) => row.id)).toEqual([third, reply]);
    expect(page.hasMore).toBe(true);

    const older = await service.list(parent.token, {
      orgId: world.orgId,
      channelId,
      limit: 2,
      before: page.nextCursor!,
    });
    expect(older.messages.map((row) => row.id)).toEqual([first, second]);
    expect(older.hasMore).toBe(false);
  });

  it('reads messages by id, and a thread with its parent message', async () => {
    const byIds = await service.list(tutor.token, {
      orgId: world.orgId,
      messageIds: [second],
    });
    expect(byIds.messages.map((row) => row.id)).toEqual([second]);

    const thread = await service.list(tutor.token, {
      orgId: world.orgId,
      threadId,
      parentMessageId: first,
    });
    expect(thread.messages.map((row) => row.id)).toEqual([first, reply]);
  });

  it('gives threads with their participants', async () => {
    const threads = await service.threads(parent.token, {
      orgId: world.orgId,
      channelId,
    });
    expect(threads.threads.map((row) => row.id)).toEqual([threadId]);
    expect(threads.participants.map((row) => row.profile_id)).toEqual([tutor.profileId]);
  });

  it('gives someone outside the channel nothing', async () => {
    const rows = await service.list(outsider.token, { orgId: world.orgId, channelId });
    expect(rows.messages).toEqual([]);
    expect(rows.payloads).toEqual([]);
    const threads = await service.threads(outsider.token, {
      orgId: world.orgId,
      threadId,
    });
    expect(threads).toEqual({ threads: [], participants: [] });
  });
});
