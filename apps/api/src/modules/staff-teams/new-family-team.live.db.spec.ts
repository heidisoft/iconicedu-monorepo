import { NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ProfilesService } from '@iconicedu/api/modules/profiles/profiles.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { DefaultFamilyLeadService } from '../staff-assignments/default-family-lead.service';
import { StaffTeamsService } from './staff-teams.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
type Published = { eventType: string; scope: { userId?: string } };
const mockPublished: Published[] = [];
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async (event: Published) => {
    mockPublished.push(event);
    return null;
  },
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-036 §11: the team every new family joins as its home team. */
describeLive('the team for new families (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let teams: StaffTeamsService;
  let owner: Person, staff: Person;
  let north: string;
  const profiles = new ProfilesService({ seedDefaults: async () => {} } as never);

  /** Adds a child, which makes the parent's family the first time; returns the family. */
  const addChild = async (parent: Person, firstName: string) => {
    await profiles.createChildProfile(parent.token, {
      orgId: world.orgId,
      displayName: firstName,
      firstName,
      lastName: 'Rivera',
      birthYear: 2015,
      gradeLevel: 'grade-5',
    });
    const [link] = await world.rows('family_links', {
      org_id: world.orgId,
      guardian_account_id: parent.accountId,
    });
    return link!.family_id as string;
  };
  const homesOf = (familyId: string) =>
    world.rows('staff_team_families', { org_id: world.orgId, family_id: familyId });
  const choose = (teamId: string | null, by: Person = owner) =>
    teams.saveNewFamilyTeam(by.authUserId, { orgId: world.orgId, teamId });
  const team = (name: string, members: Person[] = [staff]) =>
    teams
      .create(owner.authUserId, {
        orgId: world.orgId,
        name,
        description: null,
        memberProfileIds: members.map((person) => person.profileId),
        learningSpaceIds: [],
        familyIds: [],
        tutorProfileIds: [],
      })
      .then((made) => made.id);

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    teams = new StaffTeamsService(prisma as unknown as PrismaService);
    [owner, staff] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Lee' }),
    ]);
    north = await team('North pod');
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('puts each family made after the choice on the team, once', async () => {
    const before = await world.person('guardian');
    const older = await addChild(before, 'Kit');

    expect(await choose(north)).toEqual({ teamId: north });
    expect((await teams.list(owner.authUserId, world.orgId)).newFamilyTeamId).toBe(north);
    const opened = (await teams.list(owner.authUserId, world.orgId)).teams[0]!.version;

    const parent = await world.person('guardian');
    const family = await addChild(parent, 'Ana');
    expect(await homesOf(family)).toMatchObject([{ team_id: north, ended_at: null }]);
    // A family made before the choice is left alone, even when it adds a child.
    await addChild(before, 'Sol');
    expect(await homesOf(older)).toEqual([]);
    // Another child is not another family.
    await addChild(parent, 'Ben');
    expect(await homesOf(family)).toHaveLength(1);

    const [listed] = (await teams.list(owner.authUserId, world.orgId)).teams;
    expect(listed!.families.map((home) => home.familyId)).toContain(family);
    // The team has a new version, so an editor opened before can't drop the family unseen.
    expect(listed!.version).not.toBe(opened);
    expect(
      await prisma.auditEvent.findFirst({
        where: { orgId: world.orgId, action: 'staff_team.updated', targetId: north },
        orderBy: { occurredAt: 'desc' },
        select: { details: true },
      }),
    ).toMatchObject({ details: { name: 'North pod', newFamily: expect.any(String) } });
  }, 60_000);

  it('leaves a family taken off the team by hand off', async () => {
    await choose(north);
    const family = await addChild(await world.person('guardian'), 'Ivy');
    const [now] = (await teams.list(owner.authUserId, world.orgId)).teams.filter(
      (other) => other.id === north,
    );
    await teams.update(owner.authUserId, north, {
      orgId: world.orgId,
      name: now!.name,
      description: now!.description,
      memberProfileIds: now!.members.map((member) => member.profileId),
      learningSpaceIds: now!.classrooms.map((room) => room.learningSpaceId),
      familyIds: now!.families.map((home) => home.familyId).filter((id) => id !== family),
      tutorProfileIds: [],
      version: now!.version,
    });
    // Called again, as a second way of making the family would.
    const { data, error } = await world.service.rpc('assign_default_family_team', {
      p_org_id: world.orgId,
      p_family_id: family,
    });
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(await homesOf(family)).toMatchObject([{ ended_at: expect.any(String) }]);
  }, 60_000);

  it('records the choice once, and only when it changes', async () => {
    await choose(north);
    const audits = await prisma.auditEvent.findMany({
      where: { orgId: world.orgId, action: 'staff_team.new_families' },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.details).toEqual({ teamId: north, name: 'North pod' });
  });

  it('stops when turned off, and when the team is archived', async () => {
    expect(await choose(null)).toEqual({ teamId: null });
    const first = await addChild(await world.person('guardian'), 'Max');
    expect(await homesOf(first)).toEqual([]);

    const south = await team('South pod');
    await choose(south);
    await teams.archive(owner.authUserId, south, world.orgId);
    expect((await teams.list(owner.authUserId, world.orgId)).newFamilyTeamId).toBeNull();
    const second = await addChild(await world.person('guardian'), 'Zoe');
    expect(await homesOf(second)).toEqual([]);
  }, 60_000);

  it('can be set only by people who assign staff, to an active team', async () => {
    await expect(choose(north, staff)).rejects.toThrow('permission');
    await expect(
      teams.saveNewFamilyTeam(owner.authUserId, { orgId: world.orgId }),
    ).rejects.toThrow('teamId must be an id');
    await expect(choose('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  describe('a lead from the team (§12)', () => {
    let ada: Person, bo: Person, even: string;
    const leadOf = async (familyId: string) => {
      const rows = await world.rows('staff_assignments', {
        org_id: world.orgId,
        family_id: familyId,
        role: 'lead',
      });
      return rows.map((row) => row.staff_profile_id);
    };
    const newFamily = async (name: string) => {
      const parent = await world.person('guardian');
      return { parent, family: await addChild(parent, name) };
    };

    beforeAll(async () => {
      [ada, bo] = await Promise.all([
        world.person('staff', { role: 'staff', name: 'Ada' }),
        world.person('staff', { role: 'staff', name: 'Bo' }),
      ]);
      even = await team('Even pod', [ada, bo]);
      await choose(even);
    }, 60_000);

    it('spreads new families across the team, and tells the lead and the parent', async () => {
      mockPublished.length = 0;
      const first = await newFamily('Cal');
      expect(await leadOf(first.family)).toEqual([ada.profileId]);
      expect(mockPublished.map((event) => [event.eventType, event.scope.userId])).toEqual(
        [
          ['staff.assignment.added', ada.profileId],
          ['staff.contact.changed', first.parent.profileId],
        ],
      );
      expect(await leadOf((await newFamily('Dee')).family)).toEqual([bo.profileId]);
      expect(await leadOf((await newFamily('Eli')).family)).toEqual([ada.profileId]);
      expect(
        await prisma.auditEvent.findMany({
          where: { orgId: world.orgId, targetId: first.family },
          select: { details: true },
        }),
      ).toMatchObject([{ details: { fromTeam: 'Even pod' } }]);
    }, 60_000);

    it('skips people who are away', async () => {
      const day = (offset: number) =>
        new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
      // Bo leads fewer families, but is away.
      const { data: periodId, error } = await world.service.rpc('add_staff_away_period', {
        p_org_id: world.orgId,
        p_account_id: bo.accountId,
        p_starts_on: day(-1),
        p_ends_on: day(3),
        p_actor_account_id: owner.accountId,
      });
      expect(error).toBeNull();
      expect(await leadOf((await newFamily('Fay')).family)).toEqual([ada.profileId]);
      await world.service.rpc('remove_staff_away_period', {
        p_org_id: world.orgId,
        p_period_id: periodId,
        p_actor_account_id: owner.accountId,
      });
    }, 60_000);

    it('gives way to the lead for new families', async () => {
      const defaults = new DefaultFamilyLeadService(prisma as never);
      await defaults.set(owner.authUserId, {
        orgId: world.orgId,
        profileId: owner.profileId,
      });
      const { family } = await newFamily('Gus');
      expect(await leadOf(family)).toEqual([owner.profileId]);
      // It is still on the team.
      expect(await homesOf(family)).toMatchObject([{ team_id: even }]);
      await defaults.set(owner.authUserId, { orgId: world.orgId, profileId: null });
    }, 60_000);
  });
});
