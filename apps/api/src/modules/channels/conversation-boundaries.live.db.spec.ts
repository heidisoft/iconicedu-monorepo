import { ForbiddenException } from '@nestjs/common';
import { ChannelsService } from '@iconicedu/api/modules/channels/channels.service';
import { AdminChannelWriteService } from '@iconicedu/api/modules/channels/admin-channel-write.service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { ReactionsService } from '@iconicedu/api/modules/reactions/reactions.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('conversation boundaries (live)', () => {
  let world: LiveConversations;
  let parent: Person, otherParent: Person, tutor: Person, staff: Person, student: Person;
  let suspended: Person;
  const channels = new ChannelsService({} as never, {} as never);
  const messages = new MessagesService();
  const reactions = new ReactionsService();
  const admin = new AdminChannelWriteService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [parent, otherParent, tutor, staff, student, suspended] = await Promise.all([
      world.person('guardian'),
      world.person('guardian'),
      world.person('educator'),
      world.person('staff', { role: 'staff' }),
      world.person('child'),
      world.person('guardian', { status: 'suspended' }),
    ]);
    await world.family([parent], [student]);
    await world.classroom([tutor, student, suspended]);
  }, 60_000);
  afterAll(() => world?.stop(), 60_000);

  const dm = (from: Person, to: Person) =>
    channels.ensureDirectMessageChannel(from.token, {
      orgId: world.orgId,
      profileId: from.profileId,
      otherProfileId: to.profileId,
    });
  const send = (from: Person, channelId: string, content = 'Hello') =>
    messages.sendTextMessage(from.authUserId, from.token, {
      orgId: world.orgId,
      channelId,
      senderProfileId: from.profileId,
      content,
    } as never) as Promise<{ id: string }>;

  it('opens a direct message only between people a class or family connects', async () => {
    await expect(dm(parent, tutor)).resolves.toMatchObject({
      channelId: expect.any(String),
    });
    await expect(dm(parent, student)).resolves.toBeTruthy();
    await expect(dm(student, tutor)).resolves.toBeTruthy();
    await expect(dm(staff, otherParent)).resolves.toBeTruthy();
    await expect(dm(parent, otherParent)).resolves.toBeNull();
    await expect(dm(otherParent, tutor)).resolves.toBeNull();
    await expect(dm(student, staff)).resolves.toBeNull();
    await expect(dm(suspended, tutor)).resolves.toBeNull();
  });

  it('lets the people in a conversation react, and nobody who only watches', async () => {
    const { channelId } = (await dm(parent, tutor))!;
    const { id } = await send(tutor, channelId);
    const react = (who: Person) => ({
      orgId: world.orgId,
      messageId: id,
      emoji: '👍',
      accountId: who.accountId,
      profileId: who.profileId,
    });
    await reactions.add(parent.authUserId, parent.token, react(parent));
    await expect(
      reactions.add(staff.authUserId, staff.token, react(staff)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      reactions.add(otherParent.authUserId, otherParent.token, react(otherParent)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await world.rows('message_reaction_counts', { message_id: id })).toEqual([
      expect.objectContaining({ count: 1 }),
    ]);
    await reactions.remove(parent.authUserId, parent.token, react(parent));
    expect(await world.rows('message_reaction_counts', { message_id: id })).toEqual([]);
  });

  it('refuses staff who only watch and suspended members, and lets the sender hide', async () => {
    const { channelId } = (await dm(parent, tutor))!;
    await expect(send(staff, channelId)).rejects.toBeTruthy();
    const channel = await world.channel([suspended, parent]);
    await expect(send(suspended, channel)).rejects.toBeInstanceOf(ForbiddenException);

    const { id } = await send(parent, channel);
    const hide = (who: Person) =>
      messages.setMessageHidden(who.authUserId, id, {
        orgId: world.orgId,
        profileId: who.profileId,
        isHidden: true,
      });
    await expect(hide(tutor)).rejects.toBeInstanceOf(ForbiddenException);
    await hide(parent);
    expect(await world.rows('messages', { id })).toEqual([
      expect.objectContaining({ is_hidden: true }),
    ]);
  });

  it('creates, changes and archives a channel for staff, and refuses tutors', async () => {
    const payload = (members: Person[], topic = 'Parents') =>
      ({
        basics: { kind: 'channel', topic, purpose: 'general', visibility: 'private' },
        postingPolicy: { kind: 'members-only' },
        liveSession: { enabled: true, provider: 'daily', mode: 'video' },
        participants: members.map((member) => ({ profileId: member.profileId })),
        capabilities: ['has_homework'],
      }) as never;
    const { channelId } = await admin.create(
      staff.authUserId,
      world.orgId,
      payload([parent, tutor]),
    );
    const [before] = await world.rows('channel_members', {
      channel_id: channelId,
      profile_id: parent.profileId,
    });
    await admin.update(
      staff.authUserId,
      world.orgId,
      channelId,
      payload([parent, otherParent], 'Families'),
    );
    const members = await world.rows('channel_members', { channel_id: channelId });
    const current = members.filter((row) => row.deleted_at === null);
    expect(current.map((row) => row.profile_id).sort()).toEqual(
      [parent.profileId, otherParent.profileId].sort(),
    );
    expect(current.find((row) => row.profile_id === parent.profileId)).toMatchObject({
      joined_at: before!.joined_at,
    });
    await expect(
      admin.update(tutor.authUserId, world.orgId, channelId, payload([tutor])),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await admin.setStatus(staff.authUserId, world.orgId, channelId, 'archived');
    await expect(send(parent, channelId)).rejects.toBeTruthy();
    expect(
      (await world.rows('org_audit_events', { target_id: channelId })).map(
        (row) => row.action,
      ),
    ).toEqual(['channel.created', 'channel.updated', 'channel.archived']);
  });

  it('follows the posting policy, and lets people join a public channel', async () => {
    const news = await world.channel([parent], {
      visibility: 'public',
      purpose: 'announcements',
      posting_policy_kind: 'staff-only',
      allow_threads: false,
      allow_reactions: false,
    });
    await send(staff, news, 'Term dates');
    await expect(send(parent, news)).rejects.toBeInstanceOf(ForbiddenException);

    const lounge = await world.channel([parent], { visibility: 'public' });
    const me = {
      orgId: world.orgId,
      profileId: otherParent.profileId,
      channelId: lounge,
    };
    await expect(channels.getAccess(otherParent.authUserId, me)).resolves.toMatchObject({
      mode: 'visitor',
      canPost: false,
      canJoin: true,
    });
    await expect(send(otherParent, lounge)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.join(otherParent.authUserId, me)).resolves.toMatchObject({
      mode: 'member',
      canPost: true,
    });
    await send(otherParent, lounge);
    // Someone else can't be joined on their behalf, nor a private channel entered.
    await expect(channels.join(tutor.authUserId, me)).rejects.toBeTruthy();
    const hidden = await world.channel([parent]);
    await expect(
      channels.join(otherParent.authUserId, { ...me, channelId: hidden }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
