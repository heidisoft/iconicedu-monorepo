import { randomUUID } from 'node:crypto';
import { publishUnviewedClassroomMessageActivity } from '@iconicedu/api/lib/messages/message-activity';
import { resolveSupportMessageRecipients } from '@iconicedu/api/lib/support/support-notifications';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { SessionCompletionsService } from '@iconicedu/api/modules/session-completions/session-completions.service';
import { SupportService } from '@iconicedu/api/modules/support/support.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffAssignmentsService } from './staff-assignments.service';

const mockFlag = jest.fn(async (_input: { flagKey: string }) => true);
jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/posthog-openfeature'),
  evaluateApiBooleanFlag: (input: { flagKey: string }) => mockFlag(input),
}));
type Published = { eventType: string; audienceRules?: Array<{ userIds?: string[] }> };
const mockPublished: Published[] = [];
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async (event: Published) => {
    mockPublished.push(event);
    return null;
  },
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-029 phase 3, with the default roles: Admin can't answer support or read messages. */
describeLive('dedicated staff hear first (live)', () => {
  let world: LiveConversations;
  let owner: Person, admin: Person, lead: Person, second: Person, other: Person;
  let mum: Person, dad: Person, child: Person, tutor: Person;
  let mumFamily: string, dadFamily: string;
  let classroom: { spaceId: string; channelId: string };
  let supportId: string;
  let everyone: string[];
  const support = new SupportService();

  const ids = (...people: Person[]) => people.map((person) => person.profileId).sort();
  const assign = async (
    target: { familyId: string } | { learningSpaceId: string },
    leader: Person | null,
    team: Person[] = [],
  ) => {
    const service = new StaffAssignmentsService();
    const now = await service.list(owner.authUserId, { orgId: world.orgId, ...target });
    await service.save(owner.authUserId, {
      orgId: world.orgId,
      ...target,
      leadProfileId: leader?.profileId ?? null,
      teamProfileIds: team.map((person) => person.profileId),
      version: now.version,
    });
  };
  const setStatus = async (who: Person, status: string) => {
    const { error } = await world.service
      .from('accounts')
      .update({ status })
      .eq('id', who.accountId);
    if (error) throw new Error(error.message);
  };
  const say = async (from: Person, channelId: string, values = {}) => {
    const id = randomUUID();
    const { error } = await world.service.from('messages').insert({
      id,
      org_id: world.orgId,
      channel_id: channelId,
      sender_profile_id: from.profileId,
      type: 'text',
      visibility_type: 'all',
      ...values,
    });
    if (error) throw new Error(error.message);
    return id;
  };
  const requestOf = async (messageId: string) =>
    (await world.rows('support_requests', { root_message_id: messageId }))[0]!;
  /** A new question, who owns it, and who is told. */
  const ask = async (from: Person) => {
    // An unanswered question would be joined, so start afresh.
    await world.service
      .from('support_requests')
      .update({ status: 'resolved', resolved_at: new Date().toISOString() })
      .eq('org_id', world.orgId)
      .neq('status', 'resolved');
    const messageId = await say(from, supportId);
    return {
      messageId,
      owner: (await requestOf(messageId)).assignee_profile_id,
      told: await toldOf(from, messageId),
    };
  };
  const toldOf = async (from: Person, messageId: string) =>
    (await resolveSupportMessageRecipients({
      supabase: world.service,
      orgId: world.orgId,
      messageId,
      senderProfileId: from.profileId,
    }))!.recipientIds.sort();
  /** Reports a lesson as `reporter`, for `participant`, and returns who is told. */
  const dispute = async (reporter: Person, participant = reporter, role = 'child') => {
    const scheduleId = randomUUID();
    const at = new Date(Date.now() - 3600_000).toISOString();
    const must = async (work: PromiseLike<{ error: { message: string } | null }>) => {
      const { error } = await work;
      if (error) throw new Error(error.message);
    };
    await must(
      world.service.from('class_schedules').insert({
        id: scheduleId,
        org_id: world.orgId,
        title: 'Lesson',
        start_at: at,
        end_at: new Date().toISOString(),
        visibility: 'private',
        source_kind: 'class_session',
      }),
    );
    await must(
      world.service.from('class_schedule_participants').insert({
        org_id: world.orgId,
        schedule_id: scheduleId,
        profile_id: child.profileId,
        role: 'child',
      }),
    );
    const completionId = randomUUID();
    await must(
      world.service.from('class_session_completions').insert({
        id: completionId,
        org_id: world.orgId,
        schedule_id: scheduleId,
        occurrence_key: at,
        profile_id: participant.profileId,
        role,
        learning_space_id: classroom.spaceId,
        channel_id: classroom.channelId,
        session_end_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    );
    mockPublished.length = 0;
    await new SessionCompletionsService().dispute(reporter.authUserId, {
      orgId: world.orgId,
      sessionCompletionId: completionId,
      disputeCategory: 'teacher_absent',
    } as never);
    return (mockPublished[0]?.audienceRules?.[0]?.userIds ?? []).slice().sort();
  };
  /** A classroom message nobody opened for two days, and who is told. */
  const unopened = async (from: Person) => {
    const messageId = await say(from, classroom.channelId, {
      created_at: new Date(Date.now() - 48 * 3600_000).toISOString(),
    });
    mockPublished.length = 0;
    await publishUnviewedClassroomMessageActivity({
      supabase: world.service as never,
      orgId: world.orgId,
      messageId,
      now: new Date().toISOString(),
      thresholdHours: 24,
    });
    return (mockPublished[0]?.audienceRules?.[0]?.userIds ?? []).slice().sort();
  };

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [owner, admin, lead, second, other, mum, dad, child, tutor] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'staff', name: 'Lee' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Oz' }),
      world.person('guardian'),
      world.person('guardian'),
      world.person('child'),
      world.person('educator'),
    ]);
    // Separated parents: one child, two families.
    mumFamily = await world.family([mum], [child]);
    dadFamily = await world.family([dad], [child]);
    classroom = await world.classroom([mum, child, tutor]);
    supportId = await world.channel([], {
      topic: 'Support',
      visibility: 'public',
      purpose: 'support',
      posting_policy_kind: 'everyone',
    });
    everyone = ids(owner, admin, lead, second, other);
  }, 60_000);
  afterAll(() => world?.stop(), 60_000);
  beforeEach(async () => {
    mockFlag.mockImplementation(async () => true);
    await setStatus(lead, 'active');
    await assign({ familyId: mumFamily }, null);
    await assign({ familyId: dadFamily }, null);
    await assign({ learningSpaceId: classroom.spaceId }, null);
  });

  const answerers = () => ids(owner, lead, second, other);

  it('changes nothing with nobody assigned', async () => {
    expect(await ask(mum)).toMatchObject({ owner: null, told: answerers() });
    expect(await dispute(mum, child)).toEqual(everyone);
    expect(await unopened(mum)).toEqual(everyone);
  });

  describe('a support question', () => {
    it('is the lead’s at once, and tells only them and the team', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      const asked = await ask(mum);
      expect(asked).toMatchObject({ owner: lead.profileId, told: ids(lead, second) });
      const request = await requestOf(asked.messageId);
      const detail = await support.detail(
        owner.authUserId,
        world.orgId,
        request.id as string,
      );
      expect(
        detail.events.map(({ kind, actor, toValue }) => [kind, !!actor, toValue]),
      ).toEqual([
        ['created', true, 'new'],
        ['assigned', false, 'Lee'],
      ]);
      // The other parent's questions, and a tutor's, go to everyone as before.
      expect(await ask(dad)).toMatchObject({ owner: null, told: answerers() });
      expect(await ask(tutor)).toMatchObject({ owner: null, told: answerers() });
    });

    it('goes to the team when the lead can’t act, and to everyone without one', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      await setStatus(lead, 'suspended');
      expect(await ask(mum)).toMatchObject({
        owner: second.profileId,
        told: ids(second),
      });
      await assign({ familyId: mumFamily }, lead);
      expect(await ask(mum)).toMatchObject({
        owner: null,
        told: ids(owner, second, other),
      });
    });

    it('passes over a lead whose role can’t answer support', async () => {
      await assign({ familyId: mumFamily }, admin, [second]);
      expect(await ask(mum)).toMatchObject({
        owner: second.profileId,
        told: ids(second),
      });
      await assign({ familyId: mumFamily }, admin);
      expect(await ask(mum)).toMatchObject({ owner: null, told: answerers() });
    });

    it('from a student goes to both families’ staff', async () => {
      await assign({ familyId: mumFamily }, lead);
      // The other family has nobody, so nobody is left out.
      expect(await ask(child)).toMatchObject({ owner: null, told: answerers() });
      await assign({ familyId: dadFamily }, other);
      expect(await ask(child)).toMatchObject({ owner: null, told: ids(lead, other) });
      await assign({ familyId: dadFamily }, lead, [second]);
      expect(await ask(child)).toMatchObject({
        owner: lead.profileId,
        told: ids(lead, second),
      });
    });

    it('nobody owns is heard again, and is the new lead’s once there is one', async () => {
      const { messageId } = await ask(mum);
      expect(await toldOf(mum, await say(mum, supportId))).toEqual(answerers());
      await assign({ familyId: mumFamily }, lead, [second]);
      expect((await requestOf(messageId)).assignee_profile_id).toBe(lead.profileId);
      expect(await toldOf(mum, await say(mum, supportId))).toEqual(ids(lead));
    });

    it('that becomes confidential leaves the lead and team', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      const { messageId } = await ask(mum);
      const requestId = (await requestOf(messageId)).id as string;
      await support.categorizeMine(mum.authUserId, {
        orgId: world.orgId,
        profileId: mum.profileId,
        requestId,
        category: 'confidential',
      });
      expect((await requestOf(messageId)).assignee_profile_id).toBeNull();
      expect(await toldOf(mum, messageId)).toEqual(ids(owner));
      const later = await say(mum, supportId, { thread_parent_id: messageId });
      // Nobody owns it yet, so what they add is heard too, and still not by the lead.
      expect(await toldOf(mum, later)).toEqual(ids(owner));
      const seen = await support.queue(lead.authUserId, world.orgId, 'families');
      expect(seen.requests).toEqual([]);
    });
  });

  describe('a question asked in confidence', () => {
    const messages = new MessagesService();
    const base = (from: Person, channelId = supportId) => ({
      orgId: world.orgId,
      channelId,
      senderProfileId: from.profileId,
    });
    const text = (from: Person, input: Record<string, unknown> = {}) =>
      messages.sendTextMessage(from.authUserId, from.token, {
        ...base(from),
        content: 'I am worried about something Lee said',
        ...input,
      } as never) as Promise<{ id: string }>;
    const requestWith = async (messageId: string) => {
      const [link] = await world.rows('support_request_messages', {
        message_id: messageId,
      });
      return (await world.rows('support_requests', { id: link!.request_id }))[0]!;
    };
    const unread = async (who: Person) => {
      const rows = await world.rows('channel_read_state', {
        channel_id: supportId,
        account_id: who.accountId,
      });
      return rows.reduce((sum, row) => sum + Number(row.unread_count), 0);
    };

    beforeAll(async () => {
      const { error } = await world.service.from('channel_members').insert(
        [mum, lead, owner].map((person) => ({
          org_id: world.orgId,
          channel_id: supportId,
          profile_id: person.profileId,
        })),
      );
      if (error) throw new Error(error.message);
    });

    it('never reaches the lead: no notice, owner, mention or unread count', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      await ask(mum);
      const before = { lead: await unread(lead), owner: await unread(owner) };
      const { id } = await text(mum, {
        confidential: true,
        content: 'I am worried about something @Lee said',
        mentions: [{ profileId: lead.profileId, displayName: 'Lee', start: 34, end: 38 }],
      });
      expect(await requestWith(id)).toMatchObject({
        category: 'confidential',
        assignee_profile_id: null,
        root_message_id: id,
      });
      expect(await toldOf(mum, id)).toEqual(ids(owner));
      const [message] = await world.rows('messages', { id });
      expect((message!.visibility_user_ids as string[]).slice().sort()).toEqual(
        ids(mum, owner),
      );
      const [body] = await world.rows('message_text', { message_id: id });
      expect(body!.payload).not.toHaveProperty('mentions');
      expect(await unread(lead)).toBe(before.lead);
      expect(await unread(owner)).toBe(before.owner + 1);

      const seenBy = async (who: Person) =>
        (
          await messages.getChannelMessages({
            accessToken: who.token,
            orgId: world.orgId,
            channelId: supportId,
            profileId: who.profileId,
            accountId: who.accountId,
          })
        ).map((item) => item.ids.id);
      expect(await seenBy(lead)).not.toContain(id);
      expect(await seenBy(mum)).toContain(id);
      expect(await seenBy(owner)).toContain(id);

      // What they add without choosing again stays with it.
      const more = await text(mum);
      const reply = await text(mum, { threadParentId: id });
      for (const next of [more, reply]) {
        expect((await requestWith(next.id)).root_message_id).toBe(id);
        const [row] = await world.rows('messages', { id: next.id });
        expect(row!.visibility_user_ids).not.toContain(lead.profileId);
      }
    });

    it('covers files, one or several', async () => {
      await assign({ familyId: mumFamily }, lead);
      const asset = (name: string) => ({
        name,
        storagePath: `${world.orgId}/${supportId}/files/${mum.profileId}/${name}`,
        mimeType: 'application/pdf',
      });
      await ask(mum);
      const one = (await messages.sendFileMessage(mum.authUserId, mum.token, {
        ...base(mum),
        ...asset('a.pdf'),
        confidential: true,
      })) as { id: string };
      const several = (await messages.sendFilesMessage(mum.authUserId, mum.token, {
        ...base(mum),
        assets: [asset('b.pdf'), asset('c.pdf')],
        confidential: true,
      })) as { id: string };
      expect(await toldOf(mum, one.id)).toEqual(ids(owner));
      expect(await requestWith(several.id)).toMatchObject({
        category: 'confidential',
        root_message_id: one.id,
      });
    });

    it('is refused where it would not be kept', async () => {
      const { messageId } = await ask(mum);
      await expect(
        text(mum, { confidential: true, threadParentId: messageId }),
      ).rejects.toThrow('can’t be marked confidential');
      await expect(
        text(mum, { confidential: true, channelId: classroom.channelId }),
      ).rejects.toThrow('Only a question to support');
      await expect(text(mum, { confidential: 'yes' })).rejects.toThrow('true or false');
    });
  });

  it('lists a person’s own families in the queue', async () => {
    await ask(dad);
    expect(await support.queue(lead.authUserId, world.orgId, 'families')).toMatchObject({
      requests: [],
      hasFamilies: false,
    });
    await assign({ familyId: mumFamily }, second, [lead]);
    const { messageId } = await ask(mum);
    await say(dad, supportId);
    const queue = await support.queue(lead.authUserId, world.orgId, 'families');
    expect(queue.requests.map((request) => request.threadRootMessageId)).toEqual([
      messageId,
    ]);
    expect(queue).toMatchObject({ hasFamilies: true, counts: { families: 1, open: 2 } });
    mockFlag.mockImplementation(
      async ({ flagKey }) => flagKey !== 'enable-dedicated-staff',
    );
    expect(await support.queue(lead.authUserId, world.orgId, 'families')).toMatchObject({
      requests: [],
      hasFamilies: false,
    });
  });

  describe('a disputed lesson', () => {
    it('goes to the classroom’s staff, before the family’s', async () => {
      await assign({ familyId: mumFamily }, second);
      expect(await dispute(mum, child)).toEqual(ids(second));
      // An admin can settle attendance, though not answer support.
      await assign({ learningSpaceId: classroom.spaceId }, admin, [lead]);
      expect(await dispute(mum, child)).toEqual(ids(admin, lead));
    });

    it('goes to the family that raised it, not the other parent’s', async () => {
      await assign({ familyId: mumFamily }, lead);
      await assign({ familyId: dadFamily }, other);
      expect(await dispute(mum, child)).toEqual(ids(lead));
      expect(await dispute(dad, child)).toEqual(ids(other));
      expect(await dispute(child)).toEqual(ids(lead, other));
      // A tutor has no family, so it is their students'.
      expect(await dispute(tutor, tutor, 'educator')).toEqual(ids(lead, other));
    });

    it('goes to everyone when nobody assigned can act', async () => {
      await assign({ learningSpaceId: classroom.spaceId }, lead);
      await setStatus(lead, 'suspended');
      expect(await dispute(mum, child)).toEqual(everyone);
    });
  });

  it('sends unopened messages to staff who can read them', async () => {
    await assign({ learningSpaceId: classroom.spaceId }, admin);
    expect(await unopened(mum)).toEqual(everyone);
    await assign({ familyId: mumFamily }, second);
    expect(await unopened(mum)).toEqual(ids(second));
    // The tutor's message is unopened by the child, whose other family has nobody.
    expect(await unopened(tutor)).toEqual(everyone);
    await assign({ learningSpaceId: classroom.spaceId }, admin, [lead]);
    expect(await unopened(tutor)).toEqual(ids(lead));
  });
});
