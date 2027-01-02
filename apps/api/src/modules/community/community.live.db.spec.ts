import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  COMMUNITY_RULES_VERSION,
  STANDARD_ROLE_TEMPLATES,
} from '@iconicedu/shared-types';
import { resolveRecipientsForActivityEvent } from '@iconicedu/api/lib/activity-feed/projector/recipient-resolution';
import { AdminChannelWriteService } from '@iconicedu/api/modules/channels/admin-channel-write.service';
import { ChannelsService } from '@iconicedu/api/modules/channels/channels.service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { CommunityService } from './community.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('community channels (live)', () => {
  let world: LiveConversations;
  let asker: Person, tutor: Person, other: Person, child: Person;
  let moderator: Person, staff: Person, owner: Person;
  let channelId: string;
  const messages = new MessagesService();
  const community = new CommunityService();
  const channels = new ChannelsService({} as never, {} as never);

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [asker, tutor, other, child, moderator, staff, owner] = await Promise.all([
      world.person('guardian', { name: 'Pat Askerson' }),
      world.person('educator', { name: 'Tam Teacher' }),
      world.person('guardian', { name: 'Olu Other' }),
      world.person('child', { name: 'Kit' }),
      world.person('staff', { role: 'staff', name: 'Mo Moderator' }),
      world.person('staff', { role: 'staff', name: 'Sid' }),
      world.person('staff', { role: 'owner', name: 'Oak Owner' }),
    ]);
    // The standard Moderator role, given to one member of staff.
    const [template] = STANDARD_ROLE_TEMPLATES;
    const { data: role, error } = await world.service
      .from('org_custom_roles')
      .insert({
        org_id: world.orgId,
        name: template!.name,
        permissions: template!.permissions,
      })
      .select('id')
      .single<{ id: string }>();
    if (error) throw new Error(error.message);
    const given = await world.service.from('org_member_custom_roles').insert({
      org_id: world.orgId,
      account_id: moderator.accountId,
      custom_role_id: role.id,
    });
    if (given.error) throw new Error(given.error.message);

    channelId = (
      await new AdminChannelWriteService().create(owner.authUserId, world.orgId, {
        basics: {
          kind: 'channel',
          purpose: 'community',
          topic: 'Primary maths',
          visibility: 'public',
          description: null,
          iconKey: null,
        },
        postingPolicy: { kind: 'members-only', allowThreads: true, allowReactions: true },
        // Ignored: nobody is put into a community.
        participants: [{ profileId: other.profileId }],
        membership: {
          joinMode: 'open',
          audienceKinds: ['guardian', 'educator', 'staff'],
        },
        community: { slowModeSeconds: 0, approvalPosts: 1 },
      } as never)
    ).channelId;
  }, 60_000);
  afterAll(() => world?.stop(), 60_000);

  const join = (who: Person, agreedToRules?: boolean) =>
    channels.join(who.authUserId, {
      orgId: world.orgId,
      profileId: who.profileId,
      channelId,
      agreedToRules,
    });
  const send = (from: Person, content: string, threadParentId?: string) =>
    messages.sendTextMessage(from.authUserId, from.token, {
      orgId: world.orgId,
      channelId,
      senderProfileId: from.profileId,
      content,
      threadParentId,
    } as never) as Promise<{ id: string }>;
  const refusal = async (attempt: Promise<unknown>) => {
    const error = await attempt.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    return (error as ForbiddenException).getResponse() as {
      reason: string;
      message: string;
    };
  };
  const feed = async (who: Person) =>
    (
      await messages.getChannelMessages({
        accessToken: who.token,
        orgId: world.orgId,
        channelId,
        profileId: who.profileId,
        accountId: who.accountId,
      })
    ).map((message) => message.ids.id);
  const notices = async (kind: string) =>
    (
      await world.rows('activity_events', {
        org_id: world.orgId,
        event_type: 'community.notice',
      })
    )
      .filter((row) => (row.payload as { kind: string }).kind === kind)
      .map((row) => (row.scope as { userId: string }).userId)
      .sort();
  const decide = (who: Person, id: string, body: unknown) =>
    community.decide(who.authUserId, world.orgId, id, body);

  it('lets adults in once they agree, and nobody else', async () => {
    expect(await world.rows('channel_members', { channel_id: channelId })).toHaveLength(
      0,
    );
    expect((await refusal(join(asker))).reason).toBe('agree_first');
    await expect(join(child, true)).rejects.toBeInstanceOf(ForbiddenException);
    for (const person of [asker, tutor, other]) {
      expect(await join(person, true)).toMatchObject({ isMember: true, canPost: true });
    }
    expect(await world.rows('community_agreements', { org_id: world.orgId })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          account_id: asker.accountId,
          rules_version: COMMUNITY_RULES_VERSION,
        }),
      ]),
    );
  });

  let questionId: string;
  let answerId: string;

  it('holds a first post until someone whose role allows it approves it', async () => {
    expect((await refusal(send(asker, 'How do I explain fractions?'))).reason).toBe(
      'held',
    );
    expect(await feed(tutor)).toEqual([]);
    expect(await notices('held')).toEqual([moderator.profileId, owner.profileId].sort());

    await expect(
      community.overview(staff.authUserId, world.orgId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const { heldPosts, moderators } = await community.overview(
      moderator.authUserId,
      world.orgId,
    );
    expect(moderators).toEqual(['Mo Moderator', 'Oak Owner']);
    expect(heldPosts).toMatchObject([
      { authorName: 'Pat Askerson', reasons: ['new_member'], isReply: false },
    ]);
    questionId = heldPosts[0]!.id;
    await decide(moderator, questionId, { decision: 'approve' });
    expect(await feed(tutor)).toEqual([questionId]);
    expect(await feed(moderator)).toEqual([questionId]);
    expect(await notices('approved')).toEqual([asker.profileId]);
    await expect(
      decide(owner, questionId, { decision: 'approve' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('then lets them post freely, except for links and contact details', async () => {
    const { id } = await send(asker, 'He is in year four');
    expect(await feed(tutor)).toContain(id);
    expect((await refusal(send(asker, 'Ring me on 0770 555 0100'))).reason).toBe('held');
    // Nor by editing something harmless into it.
    expect(
      (
        await refusal(
          messages.editTextMessage(asker.authUserId, asker.token, id, {
            orgId: world.orgId,
            content: 'See www.example.test',
          } as never),
        )
      ).message,
    ).toMatch(/can’t be added in an edit/);

    const [held] = (await community.overview(moderator.authUserId, world.orgId))
      .heldPosts;
    await decide(moderator, held!.id, {
      decision: 'return',
      response: 'No phone numbers.',
    });
    expect(await notices('returned')).toEqual([asker.profileId]);
    expect(await world.rows('messages', { id: held!.id })).toHaveLength(0);
  });

  it('applies slow mode, but not to moderators', async () => {
    await world.service
      .from('channels')
      .update({ slow_mode_seconds: 600 })
      .eq('id', channelId);
    expect((await refusal(send(asker, 'And another thing'))).message).toMatch(/minutes/);
    await expect(send(moderator, 'Welcome, everyone')).resolves.toBeTruthy();
    await world.service
      .from('channels')
      .update({ slow_mode_seconds: 0 })
      .eq('id', channelId);
  });

  it('shares no files', async () => {
    const refused = await refusal(
      messages.sendFileMessage(asker.authUserId, asker.token, {
        orgId: world.orgId,
        channelId,
        senderProfileId: asker.profileId,
        storagePath: `${world.orgId}/${channelId}/files/${asker.profileId}/a.pdf`,
        fileName: 'a.pdf',
        name: 'a.pdf',
        mimeType: 'application/pdf',
        size: 1,
      } as never),
    );
    expect(refused.message).toMatch(/Files can’t be shared/);
  });

  it('publishes only what each author agreed to, by first name, until they change their mind', async () => {
    const reply = 'Pat Askerson, cut a pizza into eight.';
    expect((await refusal(send(tutor, reply, questionId))).reason).toBe('held');
    const [held] = (await community.overview(moderator.authUserId, world.orgId))
      .heldPosts;
    answerId = held!.id;
    await decide(moderator, answerId, { decision: 'approve' });

    const draft = await community.draft(moderator.authUserId, world.orgId, questionId);
    expect(draft.items.map((item) => [item.authorName, item.body])).toEqual([
      ['Pat', 'How do I explain fractions?'],
      ['Tam', 'Pat, cut a pizza into eight.'],
    ]);
    const { publications } = await community.publish(moderator.authUserId, {
      orgId: world.orgId,
      rootMessageId: questionId,
      title: 'How do I explain fractions?',
      items: draft.items,
    } as never);
    const page = publications[0]!;
    expect(page).toMatchObject({ isLive: false, status: 'published' });
    expect(await notices('publish_request')).toEqual(
      [asker.profileId, tutor.profileId].sort(),
    );
    await expect(community.page(page.slug)).rejects.toBeInstanceOf(NotFoundException);

    const answer = (who: Person, agree: boolean) =>
      community.answerPublication(who.authUserId, page.id, {
        orgId: world.orgId,
        profileId: who.profileId,
        agree,
      });
    await expect(answer(other, true)).rejects.toBeInstanceOf(ConflictException);
    await answer(asker, true);
    const mine = await answer(tutor, true);
    expect(mine.publicationRequests).toMatchObject([
      { isLive: true, consent: 'agreed', bodies: ['Pat, cut a pizza into eight.'] },
    ]);
    const shown = await community.page(page.slug);
    expect(shown.items.map((item) => item.authorName)).toEqual(['Pat', 'Tam']);
    expect(JSON.stringify(shown.items)).not.toMatch(
      /Askerson|Teacher|[0-9a-f]{8}-[0-9a-f]{4}/,
    );

    await answer(tutor, false);
    await expect(community.page(page.slug)).rejects.toBeInstanceOf(NotFoundException);

    // ADR-028 §10 with ADR-040 §8: while Community channels is off, a person can still
    // see what they shared and take back a yes, but can't give one.
    await world.setAddOn('community_channels', false);
    try {
      await expect(answer(tutor, true)).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        community.mine(asker.authUserId, world.orgId, asker.profileId),
      ).resolves.toMatchObject({ publicationRequests: [{ consent: 'agreed' }] });
      // Taking it back works, and it leaves their list.
      expect((await answer(asker, false)).publicationRequests).toEqual([]);
    } finally {
      await world.setAddOn('community_channels', true);
    }
  });

  it('hides a blocked person, and closes messages between the two', async () => {
    const block = (who: Person, whom: Person) =>
      community.block(who.authUserId, {
        orgId: world.orgId,
        profileId: who.profileId,
        blockedProfileId: whom.profileId,
      });
    expect(await feed(other)).toContain(questionId);
    await block(other, asker);
    expect(await feed(other)).not.toContain(questionId);
    expect(await feed(tutor)).toContain(questionId);
    await expect(block(other, moderator)).rejects.toThrow(/staff can’t be blocked/);
    const event = {
      org_id: world.orgId,
      event_type: 'message.posted',
      actor_profile_id: asker.profileId,
      scope: { kind: 'channel', channelId },
      payload: { channelId },
      audience_rules: [],
    };
    const told = await resolveRecipientsForActivityEvent(
      world.service as never,
      event as never,
    );
    expect(told).toContain(tutor.profileId);
    expect(told).not.toContain(other.profileId);
    const mine = await community.mine(other.authUserId, world.orgId, other.profileId);
    expect(mine.blocked).toMatchObject([{ displayName: 'Pat Askerson' }]);
    await community.unblock(other.authUserId, {
      orgId: world.orgId,
      profileId: other.profileId,
      blockedProfileId: asker.profileId,
    });
    expect(await feed(other)).toContain(questionId);
  });

  it('hides every community while the add-on is off, and keeps it (ADR-040 §8)', async () => {
    const access = () =>
      channels.getAccess(tutor.authUserId, {
        orgId: world.orgId,
        profileId: tutor.profileId,
        channelId,
      });
    const listed = async () =>
      (
        await channels.directory(tutor.authUserId, {
          orgId: world.orgId,
          profileId: tutor.profileId,
        })
      ).map((entry) => entry.channelId);
    expect((await access()).canRead).toBe(true);
    expect(await listed()).toContain(channelId);

    await world.setAddOn('community_channels', false);
    try {
      expect(await access()).toMatchObject({ canRead: false, reason: 'no_access' });
      expect(await listed()).not.toContain(channelId);
      await expect(send(tutor, 'Anyone here?')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        new AdminChannelWriteService().create(owner.authUserId, world.orgId, {
          basics: {
            kind: 'channel',
            purpose: 'community',
            topic: 'Secondary maths',
            visibility: 'public',
            description: null,
            iconKey: null,
          },
          postingPolicy: {
            kind: 'members-only',
            allowThreads: true,
            allowReactions: true,
          },
          participants: [],
          membership: { joinMode: 'open', audienceKinds: ['guardian'] },
          community: { slowModeSeconds: 0, approvalPosts: 0 },
        } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    } finally {
      await world.setAddOn('community_channels', true);
    }
    // Back on: the same members, the same messages.
    expect((await access()).canRead).toBe(true);
    expect(await feed(tutor)).toContain(questionId);
  });
});
