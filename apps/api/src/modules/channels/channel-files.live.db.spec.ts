import { randomUUID } from 'node:crypto';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { ChannelFilesService } from './channel-files.service';
import { ChannelsService } from './channels.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * A channel's files (ADR-038 phase 5a) against the local database: row-level security
 * decides who sees the channel's files at all.
 */
describeLive('channel files (live)', () => {
  let world: LiveConversations;
  let tutor: Person, parent: Person, outsider: Person;
  let channelId: string;
  const files = new ChannelFilesService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [tutor, parent, outsider] = await Promise.all([
      world.person('educator', { name: 'Files Tutor' }),
      world.person('guardian', { name: 'Files Parent' }),
      world.person('guardian', { name: 'Files Outsider' }),
    ]);
    ({ channelId } = await world.classroom([tutor, parent]));
    // The database shows a file only to those who may read its message.
    const messageId = randomUUID();
    const sent = await world.service.from('messages').insert({
      id: messageId,
      org_id: world.orgId,
      channel_id: channelId,
      sender_profile_id: tutor.profileId,
      type: 'file',
      visibility_type: 'all',
    });
    if (sent.error) throw new Error(sent.error.message);
    const { error } = await world.service.from('channel_files').insert({
      id: randomUUID(),
      org_id: world.orgId,
      channel_id: channelId,
      message_id: messageId,
      sender_profile_id: tutor.profileId,
      kind: 'file',
      url: `${world.orgId}/${channelId}/worksheet.pdf`,
      name: 'worksheet.pdf',
      mime_type: 'application/pdf',
    });
    if (error) throw new Error(error.message);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('shows a member the channel’s files', async () => {
    const { files: list } = await files.list(parent.token, {
      orgId: world.orgId,
      channelId,
      profileId: parent.profileId,
    });
    expect(list.map((file) => file.name)).toEqual(['worksheet.pdf']);
    expect(list[0]!.storagePath).toBe(`${world.orgId}/${channelId}/worksheet.pdf`);
  });

  it('gives the channel’s tab settings with its details, for the mobile info sheet', async () => {
    const saved = await world.service
      .from('channels')
      .update({ ui_defaults: { disabledTabs: ['saved'] } })
      .eq('id', channelId);
    if (saved.error) throw new Error(saved.error.message);
    // Only getChannelMeta is used here, which needs neither collaborator.
    const channels = new ChannelsService(null as never, null as never);
    const meta = await channels.getChannelMeta(parent.token, {
      orgId: world.orgId,
      accountId: parent.accountId,
      channelId,
    });
    expect(meta?.ui_defaults).toEqual({ disabledTabs: ['saved'] });
  });

  it('shows someone outside the channel nothing', async () => {
    await expect(
      files.list(outsider.token, {
        orgId: world.orgId,
        channelId,
        profileId: outsider.profileId,
      }),
    ).resolves.toEqual({ files: [], media: [] });
  });
});
