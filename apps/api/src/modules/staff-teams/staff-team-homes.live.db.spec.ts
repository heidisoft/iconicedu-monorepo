import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { resolveSupportMessageRecipients } from '@iconicedu/api/lib/support/support-notifications';
import { SupportService } from '@iconicedu/api/modules/support/support.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffAssignmentsService } from '../staff-assignments/staff-assignments.service';
import { StaffTeamsService } from './staff-teams.service';

const mockFlag = jest.fn(async () => true);
jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: () => mockFlag(),
}));
type Published = {
  eventType: string;
  audienceRules?: Array<{ userIds?: string[] }>;
  payload?: Record<string, unknown>;
};
const mockPublished: Published[] = [];
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async (event: Published) => {
    mockPublished.push(event);
    return null;
  },
}));
const routedTo = () =>
  mockPublished
    .filter((event) => event.eventType === 'support.request.routed')
    .flatMap((event) => event.audienceRules?.[0]?.userIds ?? [])
    .sort();

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-036 §7–§10: home teams for families and tutors, and specialist teams. */
describeLive('staff team homes and support routing (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let teams: StaffTeamsService;
  let owner: Person, lee: Person, sam: Person, bill: Person, pay: Person;
  let mum: Person, child: Person, tutor: Person;
  let family: string;
  let supportId: string;
  const support = new SupportService();

  const ids = (...people: Person[]) => people.map((person) => person.profileId).sort();
  const team = (
    name: string,
    members: Person[],
    homes: { familyIds?: string[]; tutors?: Person[] } = {},
  ) =>
    teams.create(owner.authUserId, {
      orgId: world.orgId,
      name,
      description: null,
      memberProfileIds: members.map((person) => person.profileId),
      learningSpaceIds: [],
      familyIds: homes.familyIds ?? [],
      tutorProfileIds: (homes.tutors ?? []).map((person) => person.profileId),
    });
  const assignFamilyLead = async (leader: Person | null) => {
    const service = new StaffAssignmentsService();
    const now = await service.list(owner.authUserId, {
      orgId: world.orgId,
      familyId: family,
    });
    await service.save(owner.authUserId, {
      orgId: world.orgId,
      familyId: family,
      leadProfileId: leader?.profileId ?? null,
      teamProfileIds: [],
      version: now.version,
    });
  };
  const familyStaff = async () => {
    const { data, error } = await world.service.rpc('dedicated_staff', {
      _org_id: world.orgId,
      _learning_space_id: null,
      _family_ids: [family],
    });
    if (error) throw new Error(error.message);
    return (data as Array<{ staff_profile_id: string; role: string }>).map((row) => [
      row.staff_profile_id,
      row.role,
    ]);
  };
  const say = async (from: Person) => {
    const id = randomUUID();
    const { error } = await world.service.from('messages').insert({
      id,
      org_id: world.orgId,
      channel_id: supportId,
      sender_profile_id: from.profileId,
      type: 'text',
      visibility_type: 'all',
    });
    if (error) throw new Error(error.message);
    return id;
  };
  /** A new question: its request, and who is told. */
  const ask = async (from: Person) => {
    await world.service
      .from('support_requests')
      .update({ status: 'resolved', resolved_at: new Date().toISOString() })
      .eq('org_id', world.orgId)
      .neq('status', 'resolved');
    const messageId = await say(from);
    const [request] = await world.rows('support_requests', {
      root_message_id: messageId,
    });
    const told = (await resolveSupportMessageRecipients({
      supabase: world.service,
      orgId: world.orgId,
      messageId,
      senderProfileId: from.profileId,
    }))!.recipientIds.sort();
    return { request: request!, told };
  };
  const followersOf = async (requestId: string) =>
    (await world.rows('support_request_followers', { request_id: requestId }))
      .map((row) => row.profile_id as string)
      .sort();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    teams = new StaffTeamsService(prisma as PrismaService);
    [owner, lee, sam, bill, pay, mum, child, tutor] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Lee' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Bill' }),
      world.person('staff', { role: 'staff', name: 'Pay' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child'),
      world.person('educator', { name: 'Tia' }),
    ]);
    family = await world.family([mum], [child]);
    supportId = await world.channel([], {
      topic: 'Support',
      visibility: 'public',
      purpose: 'support',
      posting_policy_kind: 'everyone',
    });
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);
  beforeEach(async () => {
    mockFlag.mockResolvedValue(true);
    await assignFamilyLead(null);
    for (const row of (await teams.list(owner.authUserId, world.orgId)).teams) {
      await teams.archive(owner.authUserId, row.id, world.orgId);
    }
  });

  it('makes a home team the family’s team, after its lead, and never its owner', async () => {
    const pod = await team('North pod', [sam, lee], {
      familyIds: [family],
      tutors: [tutor],
    });
    expect(pod).toMatchObject({
      families: [{ familyId: family, name: expect.any(String) }],
      tutors: [
        expect.objectContaining({ profileId: tutor.profileId, displayName: 'Tia' }),
      ],
    });

    // Without a lead, the home team hears about the family's question, and nobody owns it.
    expect(await familyStaff()).toEqual(
      expect.arrayContaining([
        [sam.profileId, 'team'],
        [lee.profileId, 'team'],
      ]),
    );
    const asked = await ask(mum);
    expect(asked.request.assignee_profile_id).toBeNull();
    expect(asked.told).toEqual(ids(lee, sam));

    // With a lead, they own it; the home team comes after them, each person once.
    await assignFamilyLead(lee);
    expect(await familyStaff()).toEqual([
      [lee.profileId, 'lead'],
      [sam.profileId, 'team'],
    ]);
    expect((await ask(mum)).request.assignee_profile_id).toBe(lee.profileId);
  });

  it('sends a tutor’s question to their home team, and to everyone without one', async () => {
    const everyone = ids(owner, lee, sam, bill, pay);
    expect((await ask(tutor)).told).toEqual(everyone);
    await team('Tutor desk', [pay], { tutors: [tutor] });
    const asked = await ask(tutor);
    expect(asked.told).toEqual(ids(pay));
    expect(asked.request.assignee_profile_id).toBeNull();
  });

  it('gives a mapped category to its team, keeping the home owner as a follower', async () => {
    const billing = await team('Billing', [bill]);
    await assignFamilyLead(lee);
    await teams.saveRouting(owner.authUserId, {
      orgId: world.orgId,
      // Billing starts kept to its team (ADR-037 §6); this is the open route.
      routes: [{ category: 'billing', teamId: billing.id, keptToTeam: false }],
    });
    expect((await teams.list(owner.authUserId, world.orgId)).routing).toContainEqual({
      category: 'billing',
      teamId: billing.id,
      keptToTeam: false,
    });

    const asked = await ask(mum);
    expect(asked.request.assignee_profile_id).toBe(lee.profileId);
    mockPublished.length = 0;
    await support.categorizeMine(mum.authUserId, {
      orgId: world.orgId,
      profileId: mum.profileId,
      requestId: asked.request.id as string,
      category: 'billing',
    });
    const [moved] = await world.rows('support_requests', { id: asked.request.id });
    expect(moved!.assignee_profile_id).toBeNull();
    expect(await followersOf(asked.request.id as string)).toEqual(ids(lee, bill));
    // Both are told it moved, with the team and the topic.
    expect(routedTo()).toEqual(ids(lee, bill));
    expect(
      mockPublished.find((event) => event.eventType === 'support.request.routed')
        ?.payload,
    ).toMatchObject({
      supportRequestId: asked.request.id,
      category: 'billing',
      teamName: 'Billing',
      requesterName: 'Mum',
    });

    // Staff who pick someone in the same change keep their choice.
    const again = await ask(mum);
    mockPublished.length = 0;
    await support.update(owner.authUserId, world.orgId, again.request.id as string, {
      category: 'billing',
      assigneeProfileId: lee.profileId,
    });
    const [kept] = await world.rows('support_requests', { id: again.request.id });

    expect(kept!.assignee_profile_id).toBe(lee.profileId);
    expect(await followersOf(again.request.id as string)).toEqual([]);
    // Nobody new follows it, so nobody is told.
    expect(routedTo()).toEqual([]);

    // A routed category with no lead isn't told to everyone: its team follows from the start.
    await assignFamilyLead(null);
    await teams.saveRouting(owner.authUserId, {
      orgId: world.orgId,
      routes: [{ category: 'general', teamId: billing.id }],
    });
    const general = await ask(mum);
    expect(general.request.assignee_profile_id).toBeNull();
    expect(general.told).toEqual(ids(bill));
    await teams.saveRouting(owner.authUserId, { orgId: world.orgId, routes: [] });
  });

  it('refuses to route confidential requests or to an unknown team', async () => {
    const billing = await team('Billing', [bill]);
    await expect(
      teams.saveRouting(owner.authUserId, {
        orgId: world.orgId,
        routes: [{ category: 'confidential', teamId: billing.id }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      teams.saveRouting(owner.authUserId, {
        orgId: world.orgId,
        routes: [{ category: 'tutor_pay', teamId: randomUUID() }],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await teams.saveRouting(owner.authUserId, {
      orgId: world.orgId,
      routes: [{ category: 'tutor_pay', teamId: billing.id }],
    });
    // Tutor pay starts kept to its team.
    expect((await teams.list(owner.authUserId, world.orgId)).routing).toContainEqual({
      category: 'tutor_pay',
      teamId: billing.id,
      keptToTeam: true,
    });
    // An archived team stops receiving its category.
    await teams.archive(owner.authUserId, billing.id, world.orgId);
    expect((await teams.list(owner.authUserId, world.orgId)).routing).toContainEqual({
      category: 'tutor_pay',
      teamId: null,
      keptToTeam: false,
    });
    const actions = await prisma.auditEvent.findMany({
      where: { orgId: world.orgId, action: 'support_routing.updated' },
    });
    expect(actions.length).toBeGreaterThan(0);
  });

  it('adds a booked classroom to both home teams and gives it the family’s lead', async () => {
    const familyPod = await team('Family pod', [sam], { familyIds: [family] });
    const tutorPod = await team('Tutor pod', [pay], { tutors: [tutor] });
    await team('Unrelated', [bill]);
    await assignFamilyLead(lee);
    const classroom = await world.classroom([mum, child, tutor]);
    const add = () =>
      world.service.rpc('add_classroom_to_home_teams', {
        p_org_id: world.orgId,
        p_learning_space_id: classroom.spaceId,
        p_family_id: family,
        p_tutor_profile_id: tutor.profileId,
      });
    const first = await add();
    expect(first.error).toBeNull();
    expect(first.data).toEqual([
      expect.objectContaining({ staff_profile_id: lee.profileId }),
    ]);
    // Safe to call again: nothing more is added.
    const second = await add();
    expect(second.data).toEqual([]);

    const rows = await prisma.staffTeamClassroom.findMany({
      where: { learningSpaceId: classroom.spaceId, endedAt: null },
      select: { teamId: true },
    });
    expect(rows.map((row) => row.teamId).sort()).toEqual(
      [familyPod.id, tutorPod.id].sort(),
    );
    const { data } = await world.service.rpc('dedicated_staff', {
      _org_id: world.orgId,
      _learning_space_id: classroom.spaceId,
      _family_ids: [],
    });
    expect(
      (data as Array<{ staff_profile_id: string; role: string }>).map((row) => [
        row.staff_profile_id,
        row.role,
      ]),
    ).toEqual([
      [lee.profileId, 'lead'],
      [sam.profileId, 'team'],
      [pay.profileId, 'team'],
    ]);
  });

  it('offers Tutor pay only to tutors, and keeps a topic staff set', async () => {
    const mine = async (who: Person) =>
      support.myRequests(who.authUserId, {
        orgId: world.orgId,
        profileId: who.profileId,
      });
    const parentAsked = await ask(mum);
    const parents = await mine(mum);
    expect(parents[0]!.topics).not.toContain('tutor_pay');
    await expect(
      support.categorizeMine(mum.authUserId, {
        orgId: world.orgId,
        profileId: mum.profileId,
        requestId: parentAsked.request.id as string,
        category: 'tutor_pay',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Staff can still set it, and the parent then sees it first in their list.
    await support.update(
      owner.authUserId,
      world.orgId,
      parentAsked.request.id as string,
      {
        category: 'tutor_pay',
      },
    );
    expect((await mine(mum))[0]!.topics[0]).toBe('tutor_pay');

    const tutorAsked = await ask(tutor);
    expect((await mine(tutor))[0]!.topics).toContain('tutor_pay');
    await support.categorizeMine(tutor.authUserId, {
      orgId: world.orgId,
      profileId: tutor.profileId,
      requestId: tutorAsked.request.id as string,
      category: 'tutor_pay',
    });
    const [moved] = await world.rows('support_requests', { id: tutorAsked.request.id });
    expect(moved!.category).toBe('tutor_pay');
  });

  it('lists the classrooms each family and tutor is in, to bring along', async () => {
    const classroom = await world.classroom([mum, child, tutor]);
    const listed = await teams.list(owner.authUserId, world.orgId);
    expect(
      listed.familyOptions!.find((option) => option.familyId === family)!.classroomIds,
    ).toContain(classroom.spaceId);
    expect(
      listed.tutorOptions!.find((option) => option.profileId === tutor.profileId)!
        .classroomIds,
    ).toContain(classroom.spaceId);
  });
});
