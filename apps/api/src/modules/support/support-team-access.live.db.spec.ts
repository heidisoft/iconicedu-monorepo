import { ForbiddenException } from '@nestjs/common';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { SupportService } from '@iconicedu/api/modules/support/support.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * ADR-037 step 3b: support follows team permissions. A team that may answer support
 * answers its own families and tutors and the categories routed to it, and a category
 * kept to its team is closed to everyone else but the owner.
 */
describeLive('support by team permission (live)', () => {
  let world: LiveConversations;
  let owner: Person, staff: Person, sam: Person, rae: Person, ivy: Person;
  let mum: Person, dad: Person, kid: Person, kid2: Person;
  let supportId: string;
  const messages = new MessagesService();
  const support = new SupportService();

  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const team = async (name: string, permissions: string[], members: Person[]) => {
    const { data } = must(
      await world.service
        .from('staff_teams')
        .insert({ org_id: world.orgId, name, kind: 'home', permissions })
        .select('id')
        .single<{ id: string }>(),
    );
    for (const member of members)
      must(
        await world.service.from('staff_team_members').insert({
          org_id: world.orgId,
          team_id: data!.id,
          staff_profile_id: member.profileId,
        }),
      );
    return data!.id;
  };
  const send = (from: Person, content: string, threadParentId?: string) =>
    messages.sendTextMessage(from.authUserId, from.token, {
      orgId: world.orgId,
      channelId: supportId,
      senderProfileId: from.profileId,
      content,
      ...(threadParentId ? { threadParentId } : {}),
    } as never) as Promise<{ id: string }>;
  const ask = async (from: Person, content: string) => {
    const question = await send(from, content);
    const [request] = await world.rows('support_requests', {
      root_message_id: question.id,
    });
    return { questionId: question.id, requestId: request!.id as string };
  };
  const queued = async (who: Person) =>
    (await support.queue(who.authUserId, world.orgId, 'all')).requests
      .map((request) => request.id)
      .sort();
  const reads = async (who: Person) =>
    (
      await messages.getChannelMessages({
        accessToken: who.token,
        orgId: world.orgId,
        channelId: supportId,
        profileId: who.profileId,
        accountId: who.accountId,
      })
    ).map((message) => message.ids.id);

  let mumAsked: { questionId: string; requestId: string };
  let dadAsked: { questionId: string; requestId: string };

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [owner, staff, sam, rae, ivy, mum, dad, kid, kid2] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Stan' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('staff', { role: 'staff', name: 'Ivy' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('guardian', { name: 'Dad' }),
      world.person('child', { name: 'Kid' }),
      world.person('child', { name: 'Other kid' }),
    ]);
    // Sam, Rae and Ivy may answer nothing from their role: only from a team.
    const { data: role } = must(
      await world.service
        .from('org_custom_roles')
        .insert({ org_id: world.orgId, name: 'Hosts', permissions: ['sessions.host'] })
        .select('id')
        .single<{ id: string }>(),
    );
    for (const person of [sam, rae, ivy])
      must(
        await world.service.from('org_member_custom_roles').insert({
          org_id: world.orgId,
          account_id: person.accountId,
          custom_role_id: role!.id,
        }),
      );
    const ours = await world.family([mum], [kid]);
    await world.family([dad], [kid2]);
    const north = await team('North pod', ['support.answer'], [sam]);
    const billing = await team('Billing desk', ['support.answer'], [rae]);
    await team('Hosts only', ['sessions.host'], [ivy]);
    must(
      await world.service
        .from('staff_team_families')
        .insert({ org_id: world.orgId, team_id: north, family_id: ours }),
    );
    must(
      await world.service.from('support_category_teams').insert([
        {
          org_id: world.orgId,
          category: 'scheduling',
          team_id: billing,
          kept_to_team: false,
        },
        {
          org_id: world.orgId,
          category: 'billing',
          team_id: billing,
          kept_to_team: true,
        },
      ]),
    );
    supportId = await world.channel([], {
      topic: 'Support',
      visibility: 'public',
      purpose: 'support',
      posting_policy_kind: 'everyone',
    });
    mumAsked = await ask(mum, 'Can we move Tuesday?');
    dadAsked = await ask(dad, 'Where is the homework?');
  }, 60_000);
  afterAll(() => world?.stop(), 60_000);

  it('opens the queue to a team that answers, only for its families and routes', async () => {
    expect(await queued(staff)).toEqual([mumAsked.requestId, dadAsked.requestId].sort());
    expect(await queued(sam)).toEqual([mumAsked.requestId]);
    expect(await queued(rae)).toEqual([]);
    await expect(support.queue(ivy.authUserId, world.orgId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // A category routed to Rae's team reaches Rae, and still reaches the role.
    await support.update(owner.authUserId, world.orgId, dadAsked.requestId, {
      category: 'scheduling',
    });
    expect(await queued(rae)).toEqual([dadAsked.requestId]);
    expect(await queued(staff)).toContain(dadAsked.requestId);
    await expect(
      support.detail(sam.authUserId, world.orgId, dadAsked.requestId),
    ).rejects.toBeTruthy();
  });

  it('lets the database show a team only the support threads it may answer', async () => {
    const samReads = await reads(sam);
    expect(samReads).toContain(mumAsked.questionId);
    expect(samReads).not.toContain(dadAsked.questionId);
    expect(await reads(rae)).toContain(dadAsked.questionId);
    expect(await reads(ivy)).not.toContain(mumAsked.questionId);
  });

  it('treats a team member’s reply as an answer only where the team may answer', async () => {
    await send(sam, 'Yes, Thursday works', mumAsked.questionId);
    const [answered] = await world.rows('support_requests', { id: mumAsked.requestId });
    expect(answered).toMatchObject({ status: 'waiting' });
  });

  it('offers to assign only those who may answer the request', async () => {
    const picked = async (who: Person, requestId?: string) =>
      (await support.staff(who.authUserId, world.orgId, requestId))
        .map((person) => person.profileId)
        .sort();
    // Everyone who answers support, from the role or a team; not Ivy (hosts only).
    const everyone = await picked(owner);
    expect(everyone).toEqual(
      expect.arrayContaining([owner, staff, sam, rae].map((p) => p.profileId)),
    );
    expect(everyone).not.toContain(ivy.profileId);
    // Mum's question: the role and her family's team, not the billing desk.
    const forMum = await picked(owner, mumAsked.requestId);
    expect(forMum).toEqual(expect.arrayContaining([sam.profileId, staff.profileId]));
    expect(forMum).not.toContain(rae.profileId);
    // Someone who can't open the request can't list its people.
    await expect(
      support.staff(rae.authUserId, world.orgId, mumAsked.requestId),
    ).rejects.toBeTruthy();
  });

  it('keeps a kept category to its team and the owner', async () => {
    const asked = await ask(mum, 'I was charged twice');
    expect(await queued(sam)).toContain(asked.requestId);
    await support.update(owner.authUserId, world.orgId, asked.requestId, {
      category: 'billing',
    });
    expect(await queued(rae)).toContain(asked.requestId);
    expect(await queued(owner)).toContain(asked.requestId);
    // Not the role, and not the family's own team.
    expect(await queued(staff)).not.toContain(asked.requestId);
    expect(await queued(sam)).not.toContain(asked.requestId);
    expect(await reads(staff)).not.toContain(asked.questionId);
    expect(await reads(rae)).toContain(asked.questionId);

    // Only the team and the owner can be given it.
    expect(
      (await support.staff(rae.authUserId, world.orgId, asked.requestId))
        .map((person) => person.profileId)
        .sort(),
    ).toEqual([owner.profileId, rae.profileId].sort());
    await support.update(rae.authUserId, world.orgId, asked.requestId, {
      assigneeProfileId: rae.profileId,
    });
    await expect(
      support.update(rae.authUserId, world.orgId, asked.requestId, {
        assigneeProfileId: staff.profileId,
      }),
    ).rejects.toBeTruthy();
  });

  it('tells the mover a request moved to a kept topic is no longer theirs', async () => {
    const asker = await world.person('guardian', { name: 'Gran' });
    const asked = await ask(asker, 'Why was I billed for June?');
    await support.update(staff.authUserId, world.orgId, asked.requestId, {
      assigneeProfileId: staff.profileId,
    });
    const moved = await support.update(staff.authUserId, world.orgId, asked.requestId, {
      category: 'billing',
    });
    expect(moved.openToYou).toBe(false);
    // Its owner could not answer it there, so it went back to the team.
    expect(moved.assignee).toBeNull();
    await expect(
      support.detail(staff.authUserId, world.orgId, asked.requestId),
    ).rejects.toBeTruthy();
    expect(
      (await support.detail(rae.authUserId, world.orgId, asked.requestId)).openToYou,
    ).toBe(true);
  });

  it('gives a request moved to a kept topic only to someone who may answer it there', async () => {
    const asker = await world.person('guardian', { name: 'Pop' });
    const asked = await ask(asker, 'Can I pay by card?');
    // Stan answers by role, but billing is kept to Rae's team.
    await expect(
      support.update(owner.authUserId, world.orgId, asked.requestId, {
        category: 'billing',
        assigneeProfileId: staff.profileId,
      }),
    ).rejects.toBeTruthy();
    const [unchanged] = await world.rows('support_requests', { id: asked.requestId });
    expect(unchanged).toMatchObject({ category: 'general', assignee_profile_id: null });

    const given = await support.update(owner.authUserId, world.orgId, asked.requestId, {
      category: 'billing',
      assigneeProfileId: rae.profileId,
    });
    expect(given).toMatchObject({ category: 'billing', openToYou: true });
    expect(given.assignee?.profileId).toBe(rae.profileId);
  });
});
