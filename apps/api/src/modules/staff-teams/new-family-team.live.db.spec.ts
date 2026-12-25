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
import { StaffTeamsService } from './staff-teams.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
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
  const team = (name: string) =>
    teams
      .create(owner.authUserId, {
        orgId: world.orgId,
        name,
        description: null,
        memberProfileIds: [staff.profileId],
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
});
