import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { ChannelRowsService } from './channel-rows.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * Channel rows behind web's channel builders and sidebar (ADR-038 phase 5e), against the
 * local database: the person's session reads them, so row-level security decides.
 */
describeLive('channel rows (live)', () => {
  let world: LiveConversations;
  let tutor: Person, parent: Person, outsider: Person;
  let channelId: string, dmId: string;
  const dmKey = `dm-key-${Date.now()}`;
  const service = new ChannelRowsService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [tutor, parent, outsider] = await Promise.all([
      world.person('educator', { name: 'Rows Tutor' }),
      world.person('guardian', { name: 'Rows Parent' }),
      world.person('guardian', { name: 'Rows Outsider' }),
    ]);
    ({ channelId } = await world.classroom([tutor, parent]));
    dmId = await world.channel([tutor, parent], { kind: 'dm', dm_key: dmKey });
    const insert = async (table: string, values: Record<string, unknown>) => {
      const { error } = await world.service.from(table).insert(values);
      if (error) throw new Error(`${table}: ${error.message}`);
    };
    await insert('channel_capabilities', {
      org_id: world.orgId,
      channel_id: channelId,
      capability: 'has_homework',
    });
    // Joining a channel already gave each member a read state.
    const { error } = await world.service
      .from('channel_read_state')
      .update({ unread_count: 3 })
      .match({ channel_id: channelId, account_id: parent.accountId })
      .is('thread_id', null);
    if (error) throw new Error(error.message);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('gives a member every channel they can see, with members, capabilities and their read state', async () => {
    const rows = await service.list(parent.token, {
      orgId: world.orgId,
      accountId: parent.accountId,
    });

    // The org's own channels (such as its announcements) come too.
    expect(rows.channels.map((row) => row.id)).toEqual(
      expect.arrayContaining([channelId, dmId]),
    );
    expect(rows.members.filter((row) => row.channel_id === channelId)).toHaveLength(2);
    expect(rows.capabilities.map((row) => row.capability)).toEqual(['has_homework']);
    expect(rows.readStates.every((row) => row.account_id === parent.accountId)).toBe(
      true,
    );
    expect(
      rows.readStates.find((row) => row.channel_id === channelId)?.unread_count,
    ).toBe(3);
    expect(rows.threadReadStates).toEqual([]);
  });

  it('narrows to one channel, by id or by direct-message key', async () => {
    const byId = await service.list(tutor.token, { orgId: world.orgId, channelId });
    expect(byId.channels.map((row) => row.id)).toEqual([channelId]);
    expect(byId.capabilities).toHaveLength(1);
    expect(byId.readStates).toEqual([]);

    const byKey = await service.list(tutor.token, { orgId: world.orgId, dmKey });
    expect(byKey.channels.map((row) => row.id)).toEqual([dmId]);
    expect(byKey.members).toHaveLength(2);
  });

  it('gives someone outside the channels none of them', async () => {
    const rows = await service.list(outsider.token, {
      orgId: world.orgId,
      channelId,
      accountId: parent.accountId,
    });
    expect(rows).toEqual({
      channels: [],
      members: [],
      capabilities: [],
      readStates: [],
      threadReadStates: [],
    });
  });

  it('returns only the read states the person’s own accounts hold', async () => {
    await expect(
      service.readStates(parent.token, world.orgId, [parent.accountId]),
    ).resolves.toMatchObject({
      channels: expect.arrayContaining([
        expect.objectContaining({ channel_id: channelId }),
      ]),
      threads: [],
    });
    await expect(
      service.readStates(outsider.token, world.orgId, [parent.accountId]),
    ).resolves.toEqual({ channels: [], threads: [] });
  });
});
