import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ChannelsService } from '@iconicedu/api/modules/channels/channels.service';
import { GroupMessagesService } from '@iconicedu/api/modules/channels/group-messages.service';
import { AdminChannelWriteService } from '@iconicedu/api/modules/channels/admin-channel-write.service';
import { ConversationAuditService } from '@iconicedu/api/modules/conversation-audit/conversation-audit.service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { ReactionsService } from '@iconicedu/api/modules/reactions/reactions.service';
import {
  listAcknowledgements,
  setAcknowledgement,
} from '@iconicedu/api/modules/messages/message-acknowledgements';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** Rows in a stable order: PostgREST returns them unordered. */
const byRowId = (rows: Record<string, unknown>[]) =>
  [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

describeLive('conversation boundaries (live)', () => {
  let world: LiveConversations;
  let parent: Person, otherParent: Person, tutor: Person, staff: Person, student: Person;
  let suspended: Person;
  const channels = new ChannelsService({} as never, {} as never);
  const groups = new GroupMessagesService(channels);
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
      (await world.rows('audit_events', { target_id: channelId }))
        .sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)))
        .map((row) => row.action),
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

    const lounge = await world.channel([parent], {
      visibility: 'public',
      join_mode: 'open',
    });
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

  it('audits a direct message once per sitting, with edits and deletions, unseen', async () => {
    const audit = new ConversationAuditService();
    const { channelId } = (await dm(parent, tutor))!;
    const edited = await send(parent, channelId, 'Before the edit');
    await messages.editTextMessage(parent.authUserId, parent.token, edited.id, {
      orgId: world.orgId,
      content: 'After the edit',
    } as never);
    const deleted = await send(tutor, channelId, 'Since deleted');
    await messages.deleteMessage(tutor.authUserId, tutor.token, deleted.id, {
      orgId: world.orgId,
      profileId: tutor.profileId,
    });
    const traces = async () => ({
      members: byRowId(await world.rows('channel_members', { channel_id: channelId })),
      read: byRowId(await world.rows('channel_read_state', { channel_id: channelId })),
    });
    const before = await traces();

    const reason = 'Checking a report from a parent';
    const page = await audit.read(staff.authUserId, world.orgId, channelId, { reason });
    await audit.read(staff.authUserId, world.orgId, channelId, { reason });
    const byId = new Map(page.messages.map((message) => [message.id, message]));
    expect(byId.get(edited.id)).toMatchObject({
      text: 'After the edit',
      earlierVersions: [{ text: 'Before the edit' }],
    });
    expect(byId.get(deleted.id)).toMatchObject({
      text: 'Since deleted',
      deletedAt: expect.any(String),
      isErased: false,
    });
    expect(await traces()).toEqual(before);
    const events = await world.rows('audit_events', {
      target_id: channelId,
      action: 'conversation.audited',
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.details).toMatchObject({ reason });

    await expect(
      audit.read(parent.authUserId, world.orgId, channelId, { reason }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // The permission opens the audit, not the conversation itself.
    await expect(
      channels.getAccess(staff.authUserId, {
        orgId: world.orgId,
        profileId: staff.profileId,
        channelId,
      }),
    ).resolves.toMatchObject({ mode: 'none', canRead: false });

    const conversation = await audit.conversation(
      staff.authUserId,
      world.orgId,
      channelId,
    );
    expect(conversation.participants.map((person) => person.id).sort()).toEqual(
      [parent.profileId, tutor.profileId].sort(),
    );
  });

  it('audits a classroom with its threads and private messages, unseen', async () => {
    const audit = new ConversationAuditService();
    const { channelId } = await world.classroom([tutor, student, parent]);
    const root = await send(tutor, channelId, 'Homework is up');
    const reply = (await messages.sendTextMessage(student.authUserId, student.token, {
      orgId: world.orgId,
      channelId,
      senderProfileId: student.profileId,
      content: 'Which page?',
      threadParentId: root.id,
    } as never)) as { id: string };
    // Written directly: sending to some people only is behind a rollout flag.
    const aside = { id: randomUUID() };
    await world.service
      .from('messages')
      .insert({
        id: aside.id,
        org_id: world.orgId,
        channel_id: channelId,
        sender_profile_id: tutor.profileId,
        type: 'text',
        visibility_type: 'specific-users',
        visibility_user_ids: [tutor.profileId, student.profileId],
      })
      .throwOnError();
    await world.service
      .from('message_text')
      .insert({
        org_id: world.orgId,
        message_id: aside.id,
        payload: { text: 'Only for you' },
      })
      .throwOnError();
    const members = byRowId(
      await world.rows('channel_members', { channel_id: channelId }),
    );

    const reason = 'Checking a report from a parent';
    const read = (threadParentId?: string) =>
      audit.read(staff.authUserId, world.orgId, channelId, { reason, threadParentId });
    const page = await read();
    expect(page.conversation).toMatchObject({
      kind: 'channel',
      title: expect.any(String),
      participants: [],
      memberCount: members.length,
      isSupport: false,
    });
    const byId = new Map(page.messages.map((message) => [message.id, message]));
    expect(byId.get(root.id)).toMatchObject({ replyCount: 1, visibleTo: null });
    expect(byId.get(aside.id)).toMatchObject({
      text: 'Only for you',
      visibleTo: [expect.stringMatching(/^child/)],
    });
    expect(byId.has(reply.id)).toBe(false);
    expect((await read(root.id)).messages).toEqual([
      expect.objectContaining({
        id: reply.id,
        text: 'Which page?',
        threadParentId: root.id,
        replyCount: 0,
      }),
    ]);
    // Neither page nor thread leaves the auditor in the class or marks anything read.
    expect(
      byRowId(await world.rows('channel_members', { channel_id: channelId })),
    ).toEqual(members);
    expect(
      await world.rows('channel_read_state', {
        channel_id: channelId,
        account_id: staff.accountId,
      }),
    ).toEqual([]);
    const events = await world.rows('audit_events', {
      target_id: channelId,
      action: 'conversation.audited',
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.details).toEqual({
      reason,
      kind: 'channel',
      title: page.conversation.title,
    });
  });

  it('starts a group from a chat, opens it for its people only, and lets them leave', async () => {
    const as = (who: Person) => ({
      authUserId: who.authUserId,
      accessToken: who.token,
      orgId: world.orgId,
      profileId: who.profileId,
    });
    const { channelId: chat } = (await dm(parent, tutor))!;
    await send(parent, chat, 'Only between us');

    const options = await groups.options(as(parent), chat);
    expect(options.members.map((member) => member.profileId).sort()).toEqual(
      [parent.profileId, tutor.profileId].sort(),
    );
    expect(options.candidates).toEqual([
      expect.objectContaining({ profileId: student.profileId, problem: null }),
    ]);

    const first = await groups.start(as(parent), [student.profileId], chat);
    expect(first).toMatchObject({ created: true, addedGuardians: [] });
    const group = first.channelId;
    expect(group).not.toBe(chat);
    // The same people have one group, whoever asks for it.
    await expect(
      groups.start(as(tutor), [parent.profileId, student.profileId]),
    ).resolves.toMatchObject({ channelId: group, created: false });
    await send(student, group, 'Hello both');
    await expect(send(otherParent, group)).rejects.toBeInstanceOf(ForbiddenException);
    // The chat it came from stays private to the two who had it.
    await expect(groups.origin(as(parent), group)).resolves.toEqual({
      startedFrom: [expect.stringMatching(/^educator/)],
    });
    await expect(groups.origin(as(student), group)).resolves.toEqual({
      startedFrom: null,
    });
    const listed = await channels.getDirectMessages(student.token, {
      orgId: world.orgId,
      profileId: student.profileId,
      accountId: student.accountId,
    });
    expect(listed.find((item) => item.id === group)).toMatchObject({
      kind: 'group_dm',
      last_message_text: 'Hello both',
      participants: expect.arrayContaining([
        expect.objectContaining({ id: parent.profileId }),
        expect.objectContaining({ id: tutor.profileId }),
      ]),
    });

    // Staff who pick a student and a tutor bring the student's parent along.
    await expect(
      groups.start(as(staff), [tutor.profileId, student.profileId]),
    ).resolves.toMatchObject({ created: true, addedGuardians: [expect.any(String)] });
    await expect(
      groups.start(as(parent), [otherParent.profileId], chat),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      groups.start(as(otherParent), [student.profileId], chat),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(groups.leave(as(parent), group)).rejects.toThrow(/one parent has to/);
    await groups.leave(as(student), group);
    await expect(send(student, group)).rejects.toBeInstanceOf(ForbiddenException);
    await groups.leave(as(parent), group);
    expect(await world.rows('channels', { id: group })).toEqual([
      expect.objectContaining({ status: 'archived' }),
    ]);
    const again = await groups.start(as(parent), [student.profileId], chat);
    expect(again).toMatchObject({ created: true });
    expect(again.channelId).not.toBe(group);
  });

  it('keeps announcements for their audience, with urgent posts and read confirmations', async () => {
    // An earlier case makes an invite-only one; the organization's own is the automatic one.
    const bootstrapped = (
      await world.rows('channels', { org_id: world.orgId, purpose: 'announcements' })
    ).filter((row) => row.join_mode === 'automatic');
    expect(bootstrapped).toHaveLength(1);
    const [news] = bootstrapped;
    const newsId = String(news.id);
    const members = async () =>
      (await world.rows('channel_members', { channel_id: newsId }))
        .filter((row) => row.deleted_at === null)
        .map((row) => row.profile_id);
    // Every organization has one, with its parents, tutors and staff in it.
    expect(news).toMatchObject({
      join_mode: 'automatic',
      posting_policy_kind: 'staff-only',
    });
    expect(await members()).toEqual(
      expect.arrayContaining([parent.profileId, tutor.profileId, staff.profileId]),
    );
    expect(await members()).not.toContain(student.profileId);
    expect(await members()).not.toContain(suspended.profileId);

    const { id } = (await messages.sendTextMessage(staff.authUserId, staff.token, {
      orgId: world.orgId,
      channelId: newsId,
      senderProfileId: staff.profileId,
      content: 'Closed today for snow',
      urgent: true,
      askAcknowledgement: true,
    })) as { id: string };
    const lounge = await world.channel([staff]);
    await expect(
      messages.sendTextMessage(staff.authUserId, staff.token, {
        orgId: world.orgId,
        channelId: lounge,
        senderProfileId: staff.profileId,
        content: 'Not news',
        urgent: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const as = (who: Person) => ({ orgId: world.orgId, profileId: who.profileId });
    await setAcknowledgement(parent.authUserId, id, {
      ...as(parent),
      acknowledged: true,
    });
    await setAcknowledgement(parent.authUserId, id, {
      ...as(parent),
      acknowledged: true,
    });
    await expect(
      setAcknowledgement(student.authUserId, id, { ...as(student), acknowledged: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const seen = await messages.getChannelMessages({
      accessToken: parent.token,
      orgId: world.orgId,
      channelId: newsId,
      profileId: parent.profileId,
      accountId: parent.accountId,
    });
    expect(seen.find((message) => message.ids.id === id)?.notice).toEqual({
      urgent: true,
      asksAcknowledgement: true,
      acknowledgedByMe: true,
      acknowledgedCount: 1,
    });
    await expect(
      listAcknowledgements(parent.authUserId, id, as(parent)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      listAcknowledgements(staff.authUserId, id, as(staff)),
    ).resolves.toMatchObject({
      people: [expect.objectContaining({ profileId: parent.profileId })],
    });

    // A suspended tutor stops receiving them.
    await world.service
      .from('accounts')
      .update({ status: 'suspended' })
      .eq('id', tutor.accountId);
    expect(await members()).not.toContain(tutor.profileId);
    await world.service
      .from('accounts')
      .update({ status: 'active' })
      .eq('id', tutor.accountId);
    expect(await members()).toContain(tutor.profileId);
  });

  it('lists open channels to their audience, who join and leave them', async () => {
    const lounge = await world.channel([], {
      topic: 'Parents lounge',
      visibility: 'public',
      join_mode: 'open',
      audience_kinds: ['guardian', 'staff'],
    });
    const as = (who: Person) => ({ orgId: world.orgId, profileId: who.profileId });
    const listed = async (who: Person) =>
      (await channels.directory(who.authUserId, as(who))).filter(
        (entry) => entry.channelId === lounge,
      );
    expect(await listed(otherParent)).toEqual([
      expect.objectContaining({
        topic: 'Parents lounge',
        isMember: false,
        memberCount: 0,
      }),
    ]);
    expect(await listed(tutor)).toEqual([]);
    // Someone it isn't for can't join it by its id either.
    await expect(
      channels.join(tutor.authUserId, { ...as(tutor), channelId: lounge }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await channels.join(otherParent.authUserId, {
      ...as(otherParent),
      channelId: lounge,
    });
    expect(await listed(otherParent)).toEqual([
      expect.objectContaining({ isMember: true, memberCount: 1 }),
    ]);
    await expect(
      groups.leave(
        {
          authUserId: otherParent.authUserId,
          accessToken: otherParent.token,
          ...as(otherParent),
        },
        lounge,
      ),
    ).resolves.toEqual({ left: true });
    expect(await listed(otherParent)).toEqual([
      expect.objectContaining({ isMember: false, memberCount: 0 }),
    ]);

    // Announcements can't be left: everyone they are for is in them.
    const [news] = (
      await world.rows('channels', { org_id: world.orgId, purpose: 'announcements' })
    ).filter((row) => row.join_mode === 'automatic');
    await expect(
      channels.leaveOpenChannel(parent.authUserId, {
        ...as(parent),
        channelId: String(news.id),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
