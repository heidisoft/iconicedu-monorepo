import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ChannelsService } from '@iconicedu/api/modules/channels/channels.service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { ConversationAuditService } from '@iconicedu/api/modules/conversation-audit/conversation-audit.service';
import { MessageReportsService } from './message-reports.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('message reports (live)', () => {
  let world: LiveConversations;
  let parent: Person, otherParent: Person, tutor: Person, child: Person;
  let staff: Person, admin: Person, owner: Person;
  let dmId: string, generalId: string, supportId: string;
  const messages = new MessagesService();
  const reports = new MessageReportsService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [parent, otherParent, tutor, child, staff, admin, owner] = await Promise.all([
      world.person('guardian', { name: 'Pat' }),
      world.person('guardian', { name: 'Olu' }),
      world.person('educator', { name: 'Tam' }),
      world.person('child', { name: 'Kit' }),
      world.person('staff', { role: 'staff', name: 'Sid' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'owner', name: 'Oak' }),
    ]);
    await world.family([parent], [child]);
    // So the tutor may start a direct message with this parent.
    await world.classroom([tutor, otherParent]);
    dmId = await world.channel([tutor, child], {
      kind: 'dm',
      dm_key: `dm:${world.orgId}`,
      posting_policy_kind: 'members-only',
    });
    generalId = await world.channel([parent, otherParent, tutor, staff, owner], {
      posting_policy_kind: 'everyone',
    });
    supportId = await world.channel([], {
      topic: 'Support',
      visibility: 'public',
      purpose: 'support',
      posting_policy_kind: 'everyone',
    });
  }, 60_000);
  afterAll(() => world?.stop(), 60_000);

  const send = (from: Person, channelId: string, content: string) =>
    messages.sendTextMessage(from.authUserId, from.token, {
      orgId: world.orgId,
      channelId,
      senderProfileId: from.profileId,
      content,
    } as never) as Promise<{ id: string }>;
  const report = (who: Person, messageId: string, extra: Record<string, unknown> = {}) =>
    reports.report(who.authUserId, who.token, {
      orgId: world.orgId,
      profileId: who.profileId,
      messageId,
      reason: 'bullying',
      ...extra,
    });
  const queue = (who: Person, view?: string) =>
    reports.queue(who.authUserId, world.orgId, view);
  const act = (who: Person, id: string, body: unknown) =>
    reports.act(who.authUserId, world.orgId, id, body);
  const told = async (reportId: string) =>
    (
      await world.rows('activity_events', {
        org_id: world.orgId,
        event_type: 'message.reported',
      })
    )
      .filter((row) => (row.payload as { reportId: string }).reportId === reportId)
      .map((row) => (row.scope as { userId: string }).userId)
      .sort();

  it('removes a direct message only through a report, and keeps the evidence', async () => {
    await send(child, dmId, 'Hello');
    const bad = await send(tutor, dmId, 'Something unkind');
    await send(child, dmId, 'That was not nice');
    // No other way in: staff can't delete it, or report what they can't read.
    await expect(
      messages.deleteMessage(staff.authUserId, staff.token, bad.id, {
        orgId: world.orgId,
        profileId: staff.profileId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(report(otherParent, bad.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(report(tutor, bad.id)).rejects.toBeInstanceOf(BadRequestException);

    // The child's parent can read the conversation, so may report it. Twice is once.
    await report(parent, bad.id, { note: 'My child was upset' });
    await report(parent, bad.id);
    const { reports: open, openCount } = await queue(staff);
    expect(openCount).toBe(1);
    expect(open[0]).toMatchObject({
      reason: 'bullying',
      subject: { displayName: 'Tam' },
      reporter: { displayName: 'Pat' },
      snippet: 'Something unkind',
      conversation: { kind: 'dm', label: 'Direct message' },
    });
    const id = open[0]!.id;
    expect(await told(id)).toEqual(
      [staff.profileId, admin.profileId, owner.profileId].sort(),
    );
    await expect(queue(tutor)).rejects.toBeInstanceOf(ForbiddenException);

    // Rewriting it afterwards changes nothing in the report.
    await messages.editTextMessage(tutor.authUserId, tutor.token, bad.id, {
      orgId: world.orgId,
      content: 'Something nice',
    } as never);
    const detail = await reports.detail(staff.authUserId, world.orgId, id);
    expect(detail.messages.map((m) => [m.text, m.isReported])).toEqual([
      ['Hello', false],
      ['Something unkind', true],
      ['That was not nice', false],
    ]);
    // Opening it showed part of a private conversation, so it is on record, once.
    await reports.detail(staff.authUserId, world.orgId, id);
    expect(
      await world.rows('audit_events', {
        org_id: world.orgId,
        action: 'message_report.viewed',
      }),
    ).toHaveLength(1);

    expect((await act(staff, id, { action: 'remove' })).isMessageDeleted).toBe(true);
    const closed = await act(staff, id, { action: 'close' });
    expect(closed).toMatchObject({ status: 'closed', outcome: 'actioned' });
    expect((await queue(staff)).openCount).toBe(0);
    expect((await queue(staff, 'closed')).reports.map((r) => r.id)).toEqual([id]);
  }, 30_000);

  it('lets an auditor flag a message, once they have audited its conversation', async () => {
    const audit = new ConversationAuditService();
    const bad = await send(tutor, dmId, 'Meet me after class');
    await messages.deleteMessage(tutor.authUserId, tutor.token, bad.id, {
      orgId: world.orgId,
      profileId: tutor.profileId,
    });
    const flag = (who: Person, body: Record<string, unknown> = { reason: 'bullying' }) =>
      reports.flagAudited(who.authUserId, {
        orgId: world.orgId,
        channelId: dmId,
        messageId: bad.id,
        body,
      });
    // Admins can't audit, and staff only what they have opened with a reason.
    await expect(flag(admin)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(flag(staff)).rejects.toThrow('Open the audit');
    const read = () =>
      audit.read(staff.authUserId, world.orgId, dmId, { reason: 'A parent is worried' });
    const flagged = async () =>
      (await read()).messages.find((message) => message.id === bad.id)!.isFlaggedByMe;
    expect(await flagged()).toBe(false);
    await expect(flag(staff, { reason: 'boring' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await flag(staff, { reason: 'bullying', note: 'Found in an audit' });
    await flag(staff);
    expect(await flagged()).toBe(true);

    const { reports: open, openCount } = await queue(admin);
    expect(openCount).toBe(1);
    expect(open[0]).toMatchObject({
      snippet: 'Meet me after class',
      subject: { displayName: 'Tam' },
      reporter: { displayName: 'Sid' },
    });
    await act(admin, open[0]!.id, { action: 'close' });
    expect(await flagged()).toBe(false);
  }, 30_000);

  it('pauses posting everywhere but support, and lets staff end it', async () => {
    const bad = await send(tutor, generalId, 'Buy now');
    await report(parent, bad.id, { reason: 'spam' });
    const id = (await queue(staff)).reports[0]!.id;
    await act(staff, id, { action: 'pause', hours: 24 });
    await expect(send(tutor, generalId, 'More')).rejects.toThrow('paused your posting');
    await expect(
      messages.editTextMessage(tutor.authUserId, tutor.token, bad.id, {
        orgId: world.orgId,
        content: 'Buy even more',
      } as never),
    ).rejects.toThrow('paused your posting');
    await send(tutor, supportId, 'Why can I not post?');
    await expect(
      new ChannelsService({} as never, {} as never).ensureDirectMessageChannel(
        tutor.token,
        {
          orgId: world.orgId,
          profileId: tutor.profileId,
          otherProfileId: otherParent.profileId,
        },
      ),
    ).rejects.toThrow('paused your posting');

    const [restriction] = await reports.restrictions(staff.authUserId, world.orgId);
    expect(restriction).toMatchObject({
      accountId: tutor.accountId,
      displayName: 'Tam',
      kind: 'pause',
      canLift: true,
    });
    await reports.lift(staff.authUserId, world.orgId, tutor.accountId, 'pause');
    await send(tutor, generalId, 'Sorry about that');

    // Suspending takes everything away until someone gives it back.
    await act(owner, id, { action: 'suspend' });
    await expect(send(tutor, supportId, 'Hello?')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await reports.lift(owner.authUserId, world.orgId, tutor.accountId, 'suspension');
    await send(tutor, supportId, 'Thank you');
    await act(owner, id, { action: 'close' });
  }, 30_000);

  it('protects staff from each other, and hides a report from the person it is about', async () => {
    const said = await send(staff, generalId, 'Rude reply');
    await report(parent, said.id);
    expect((await queue(staff)).openCount).toBe(0);
    const id = (await queue(admin)).reports[0]!.id;
    expect(await told(id)).toEqual([admin.profileId, owner.profileId].sort());
    await expect(
      reports.detail(staff.authUserId, world.orgId, id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await reports.detail(admin.authUserId, world.orgId, id)).toMatchObject({
      canPause: false,
      canSuspend: false,
    });
    await expect(act(admin, id, { action: 'pause', hours: 1 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(await act(admin, id, { action: 'close' })).toMatchObject({
      outcome: 'dismissed',
    });
  }, 30_000);

  it('sends a child-safety report only to people trusted with it', async () => {
    const worrying = await send(tutor, dmId, 'Do not tell your parents');
    await report(child, worrying.id, { reason: 'child_safety' });
    expect((await queue(staff)).openCount).toBe(0);
    expect((await queue(admin)).openCount).toBe(0);
    const { reports: seen } = await queue(owner);
    expect(seen[0]).toMatchObject({ reason: 'child_safety', isConfidential: true });
    expect(await told(seen[0]!.id)).toEqual([owner.profileId]);
    await expect(act(staff, seen[0]!.id, { action: 'close' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  }, 30_000);

  it('falls back to other moderators when it is about the only person trusted', async () => {
    const fromOwner = await send(owner, generalId, 'An owner message');
    await report(staff, fromOwner.id, { reason: 'child_safety' });
    const { reports: seen } = await queue(staff);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ isConfidential: false, reason: 'child_safety' });
    expect((await queue(owner)).reports.map((r) => r.id)).not.toContain(seen[0]!.id);
  }, 30_000);

  it('keeps other families’ support questions out of the evidence', async () => {
    await send(otherParent, supportId, 'A private billing question');
    const question = await send(parent, supportId, 'Angry words');
    await report(staff, question.id);
    const { reports: open } = await queue(staff);
    const mine = open.find((r) => r.snippet === 'Angry words')!;
    const detail = await reports.detail(staff.authUserId, world.orgId, mine.id);
    expect(detail.messages.map((m) => m.text)).toEqual(['Angry words']);
  }, 30_000);
});
