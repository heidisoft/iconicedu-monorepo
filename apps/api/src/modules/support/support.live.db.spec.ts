import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { ConversationAuditService } from '@iconicedu/api/modules/conversation-audit/conversation-audit.service';
import { MessageReportsService } from '@iconicedu/api/modules/message-reports/message-reports.service';
import { SupportService } from '@iconicedu/api/modules/support/support.service';
import {
  notifyOverdueSupportRequests,
  publishSupportMessageActivity,
} from '@iconicedu/api/lib/support/support-notifications';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('support queue (live)', () => {
  let world: LiveConversations;
  let parent: Person, otherParent: Person, tutor: Person, staff: Person, owner: Person;
  let admin: Person;
  let supportId: string;
  const messages = new MessagesService();
  const support = new SupportService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [parent, otherParent, tutor, staff, owner, admin] = await Promise.all([
      world.person('guardian'),
      world.person('guardian'),
      world.person('educator'),
      world.person('staff', { role: 'staff' }),
      world.person('staff', { role: 'owner' }),
      world.person('staff', { role: 'admin' }),
    ]);
    supportId = await world.channel([], {
      topic: 'Support',
      visibility: 'public',
      purpose: 'support',
      posting_policy_kind: 'everyone',
    });
  }, 60_000);
  afterAll(() => world?.stop(), 60_000);

  const send = (from: Person, content: string, threadParentId?: string) =>
    messages.sendTextMessage(from.authUserId, from.token, {
      orgId: world.orgId,
      channelId: supportId,
      senderProfileId: from.profileId,
      content,
      ...(threadParentId ? { threadParentId } : {}),
    } as never) as Promise<{ id: string }>;
  const mine = (who: Person) =>
    support.myRequests(who.authUserId, { orgId: world.orgId, profileId: who.profileId });
  const queue = (who: Person, view?: string) =>
    support.queue(who.authUserId, world.orgId, view);

  it('turns a question into a request staff own, answer and resolve', async () => {
    const question = await send(parent, 'My invoice shows the wrong month');
    const [request] = await mine(parent);
    expect(request).toMatchObject({
      status: 'new',
      category: 'general',
      threadRootMessageId: question.id,
      snippet: 'My invoice shows the wrong month',
    });
    expect(await mine(otherParent)).toEqual([]);

    const unassigned = await queue(staff);
    expect(unassigned.requests.map((r) => r.id)).toEqual([request!.id]);
    expect(unassigned.counts).toMatchObject({ unassigned: 1, mine: 0, open: 1 });
    // Only those who answer support see the queue.
    await expect(queue(tutor)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(queue(admin)).rejects.toBeInstanceOf(ForbiddenException);

    await support.update(staff.authUserId, world.orgId, request!.id, {
      assigneeProfileId: staff.profileId,
      category: 'billing',
    });
    await expect(
      support.update(staff.authUserId, world.orgId, request!.id, {
        assigneeProfileId: tutor.profileId,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect((await queue(staff, 'mine')).requests.map((r) => r.id)).toEqual([request!.id]);

    await send(staff, 'Fixed it, sorry about that', question.id);
    expect((await mine(parent))[0]).toMatchObject({ status: 'waiting' });

    const note = 'Refund agreed with finance';
    const detail = await support.addNote(
      staff.authUserId,
      world.orgId,
      request!.id,
      note,
    );
    expect(detail.notes.map((n) => n.body)).toEqual([note]);
    expect(detail.events.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['created', 'assigned', 'category', 'status', 'note']),
    );
    // An internal note never reaches the requester.
    expect(JSON.stringify(await mine(parent))).not.toContain(note);

    // Who reads support follows support.answer now, not the staff saved on the message.
    const newcomer = await world.person('staff', { role: 'staff' });
    const read = async (who: Person) =>
      (
        await messages.getChannelMessages({
          accessToken: who.token,
          orgId: world.orgId,
          channelId: supportId,
          profileId: who.profileId,
          accountId: who.accountId,
        })
      ).map((message) => message.ids.id);
    expect(await read(newcomer)).toContain(question.id);
    expect(await read(parent)).toContain(question.id);
    expect(await read(otherParent)).not.toContain(question.id);

    await support.update(staff.authUserId, world.orgId, request!.id, {
      status: 'resolved',
    });
    expect((await mine(parent))[0]).toMatchObject({ status: 'resolved' });
    await support.reopenMine(parent.authUserId, {
      orgId: world.orgId,
      profileId: parent.profileId,
      requestId: request!.id,
    });
    expect((await mine(parent))[0]).toMatchObject({ id: request!.id, status: 'open' });
    await expect(
      support.reopenMine(otherParent.authUserId, {
        orgId: world.orgId,
        profileId: otherParent.profileId,
        requestId: request!.id,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeps a confidential request to the requester and those trusted with it', async () => {
    await send(otherParent, 'I am worried about something a tutor said');
    const [request] = await mine(otherParent);
    await support.update(staff.authUserId, world.orgId, request!.id, {
      assigneeProfileId: staff.profileId,
    });

    await support.categorizeMine(otherParent.authUserId, {
      orgId: world.orgId,
      profileId: otherParent.profileId,
      requestId: request!.id,
      category: 'confidential',
    });
    expect((await mine(otherParent))[0]).toMatchObject({ category: 'confidential' });
    expect((await queue(staff, 'open')).requests.map((r) => r.id)).not.toContain(
      request!.id,
    );
    await expect(
      support.detail(staff.authUserId, world.orgId, request!.id),
    ).rejects.toBeInstanceOf(NotFoundException);

    const forOwner = await support.detail(owner.authUserId, world.orgId, request!.id);
    // Staff who can't see it let it go, so it isn't stuck with them.
    expect(forOwner).toMatchObject({ category: 'confidential', assignee: null });
    await expect(
      support.update(owner.authUserId, world.orgId, request!.id, {
        assigneeProfileId: staff.profileId,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      (await support.staff(owner.authUserId, world.orgId)).map((person) => [
        person.profileId,
        person.confidential,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [owner.profileId, true],
        [staff.profileId, false],
      ]),
    );

    await expect(
      support.categorizeMine(otherParent.authUserId, {
        orgId: world.orgId,
        profileId: otherParent.profileId,
        requestId: request!.id,
        category: 'class_request',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('leaves confidential and team-only questions out of an audit', async () => {
    const audit = new ConversationAuditService();
    const reports = new MessageReportsService();
    const ask = async (content: string, category?: string) => {
      // Someone new each time: a second question soon after joins the first one.
      const asker = await world.person('guardian');
      const question = await send(asker, content);
      const [request] = await mine(asker);
      if (category)
        await createSupabaseServiceClient()
          .from('support_requests')
          .update({ category })
          .eq('id', request!.id)
          .throwOnError();
      return { id: question.id, asker };
    };
    const { id: plain } = await ask('When does the term start?');
    const { id: secret, asker } = await ask(
      'Something a tutor said to me',
      'confidential',
    );
    await send(asker, 'It was on Monday', secret);
    const read = async (who: Person, threadParentId?: string) =>
      (
        await audit.read(who.authUserId, world.orgId, supportId, {
          reason: 'Checking how questions are answered',
          threadParentId,
        })
      ).messages;
    const ids = (found: Array<{ id: string }>) => found.map((message) => message.id);

    expect((await read(staff)).find((message) => message.id === plain)).toMatchObject({
      visibleTo: null,
    });
    expect(ids(await read(staff))).not.toContain(secret);
    expect(await read(staff, secret)).toEqual([]);
    const forOwner = await read(owner);
    expect(forOwner.find((message) => message.id === secret)).toMatchObject({
      replyCount: 1,
    });
    expect(await read(owner, secret)).toHaveLength(1);

    const flag = (who: Person, messageId: string) =>
      reports.flagAudited(who.authUserId, {
        orgId: world.orgId,
        channelId: supportId,
        messageId,
        body: { reason: 'bullying' },
      });
    await expect(flag(staff, secret)).rejects.toBeInstanceOf(NotFoundException);
    await expect(flag(owner, secret)).resolves.toEqual({ reported: true });
    await expect(flag(staff, plain)).resolves.toEqual({ reported: true });

    // A topic kept to its team is closed to the rest of the staff, audits included.
    const service = createSupabaseServiceClient();
    const { data: team } = await service
      .from('staff_teams')
      .insert({ org_id: world.orgId, name: 'Billing' })
      .select('id')
      .single<{ id: string }>()
      .throwOnError();
    await service
      .from('support_category_teams')
      .upsert({
        org_id: world.orgId,
        category: 'billing',
        team_id: team!.id,
        kept_to_team: true,
      })
      .throwOnError();
    const { id: billing } = await ask('My card was declined', 'billing');
    expect(ids(await read(staff))).not.toContain(billing);
    expect(ids(await read(owner))).toContain(billing);
    await service
      .from('support_category_teams')
      .delete()
      .eq('org_id', world.orgId)
      .throwOnError();
  });

  it('tells the owner and followers, and everyone only when nobody owns it', async () => {
    const service = createSupabaseServiceClient();
    const asker = await world.person('guardian');
    const heard = async (from: Person, message: { id: string }, threadReply = false) => {
      const events: Array<{ audienceRules?: Array<{ userIds?: string[] }> }> = [];
      await publishSupportMessageActivity({
        supabase: service,
        publishActivity: (async (event: (typeof events)[number]) => {
          events.push(event);
          return null;
        }) as never,
        orgId: world.orgId,
        channelId: supportId,
        channelTopic: 'Support',
        senderProfileId: from.profileId,
        senderName: 'Someone',
        messageId: message.id,
        content: 'x',
        threadId: null,
        threadReply,
        now: new Date().toISOString(),
      });
      return events.flatMap((event) => event.audienceRules?.[0]?.userIds ?? []).sort();
    };

    const question = await send(asker, 'Can I change my lesson time?');
    const everyone = await heard(asker, question);
    expect(everyone).toEqual(expect.arrayContaining([staff.profileId, owner.profileId]));
    expect(everyone).not.toContain(admin.profileId);
    expect(everyone).not.toContain(tutor.profileId);
    expect(everyone).not.toContain(asker.profileId);
    // A follow-up joins the request. While nobody owns it, everyone hears that too.
    expect(await heard(asker, await send(asker, 'Thursdays would be best'))).toEqual(
      everyone,
    );

    const [request] = await mine(asker);
    await support.update(staff.authUserId, world.orgId, request!.id, {
      assigneeProfileId: staff.profileId,
    });
    await support.follow(owner.authUserId, world.orgId, request!.id, true);
    expect(await heard(asker, await send(asker, 'Any news?', question.id), true)).toEqual(
      [owner.profileId, staff.profileId].sort(),
    );
    expect(await heard(staff, await send(staff, 'Moved it', question.id), true)).toEqual(
      [asker.profileId, owner.profileId].sort(),
    );
  });

  it('reminds everyone once when nobody answers in time', async () => {
    const service = createSupabaseServiceClient();
    const asker = await world.person('guardian');
    await send(asker, 'Nobody has replied');
    const [request] = await mine(asker);
    await service
      .from('support_requests')
      .update({ created_at: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString() })
      .eq('id', request!.id);
    const events: Array<{ dedupeKey?: string | null }> = [];
    const capture = (async (event: (typeof events)[number]) => {
      events.push(event);
      return null;
    }) as never;
    await notifyOverdueSupportRequests({ supabase: service, publishActivity: capture });
    expect(events.map((event) => event.dedupeKey)).toContain(
      `support.overdue:${request!.id}`,
    );
    const before = events.length;
    await notifyOverdueSupportRequests({ supabase: service, publishActivity: capture });
    expect(events.length).toBe(before);
  });
});
