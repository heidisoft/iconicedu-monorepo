import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffAssignmentsService } from '../staff-assignments/staff-assignments.service';
import { StaffTeamsService } from './staff-teams.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-036 §13: choosing a family's and a tutor's teams, and the team for new tutors. */
describeLive('home teams chosen from the family and the tutor (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let teams: StaffTeamsService;
  let owner: Person, lee: Person, mum: Person, child: Person, tutor: Person;
  let family: string, north: string, south: string, classroom: string;

  const team = (name: string) =>
    teams
      .create(owner.authUserId, {
        orgId: world.orgId,
        name,
        description: null,
        memberProfileIds: [lee.profileId],
        learningSpaceIds: [],
        familyIds: [],
        tutorProfileIds: [],
      })
      .then((made) => made.id);
  const classroomsOf = async (teamId: string) =>
    (await teams.list(owner.authUserId, world.orgId)).teams
      .find((other) => other.id === teamId)!
      .classrooms.map((room) => room.learningSpaceId);

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    teams = new StaffTeamsService(prisma as unknown as PrismaService);
    [owner, lee, mum, child, tutor] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Lee' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child'),
      world.person('educator', { name: 'Tia' }),
    ]);
    family = await world.family([mum], [child]);
    classroom = (await world.classroom([mum, child, tutor])).spaceId;
    [north, south] = [await team('North pod'), await team('South pod')];
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('chooses a family’s home teams from its Staff dialog, bringing its classrooms', async () => {
    const staff = new StaffAssignmentsService();
    const before = await staff.list(owner.authUserId, {
      orgId: world.orgId,
      familyId: family,
    });
    expect(before.teams).toEqual([]);
    expect(before.teamOptions?.map((option) => option.name)).toEqual([
      'North pod',
      'South pod',
    ]);

    const saved = await teams.saveFamilyTeams(owner.authUserId, family, {
      orgId: world.orgId,
      teamIds: [north],
      expectedTeamIds: [],
      withClassrooms: true,
    });
    expect(saved).toMatchObject([{ id: north, name: 'North pod', memberCount: 1 }]);
    expect(await classroomsOf(north)).toEqual([classroom]);
    const after = await staff.list(owner.authUserId, {
      orgId: world.orgId,
      familyId: family,
    });
    expect(after.teams.map((row) => row.id)).toEqual([north]);
    expect(
      await prisma.auditEvent.findFirst({
        where: { orgId: world.orgId, action: 'staff_team.updated', targetId: north },
        orderBy: { occurredAt: 'desc' },
        select: { details: true },
      }),
    ).toMatchObject({ details: { familiesAdded: 1, classroomsBrought: 1 } });

    // Moving it to South pod without its classrooms leaves North pod's as they are.
    await teams.saveFamilyTeams(owner.authUserId, family, {
      orgId: world.orgId,
      teamIds: [south],
      expectedTeamIds: [north],
    });
    expect(await classroomsOf(south)).toEqual([]);
    expect(await classroomsOf(north)).toEqual([classroom]);
  });

  it('refuses a save from an old view', async () => {
    await expect(
      teams.saveFamilyTeams(owner.authUserId, family, {
        orgId: world.orgId,
        teamIds: [],
        expectedTeamIds: [north],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('chooses a tutor’s home teams', async () => {
    expect(
      await teams.tutorTeams(owner.authUserId, tutor.profileId, world.orgId),
    ).toMatchObject({
      teams: [],
      canAssign: true,
      teamOptions: [{ id: north }, { id: south }],
    });
    await teams.saveTutorTeams(owner.authUserId, tutor.profileId, {
      orgId: world.orgId,
      teamIds: [south],
      expectedTeamIds: [],
      withClassrooms: true,
    });
    expect(
      (await teams.tutorTeams(owner.authUserId, tutor.profileId, world.orgId)).teams,
    ).toMatchObject([{ id: south }]);
    expect(await classroomsOf(south)).toEqual([classroom]);
    const [listed] = (await teams.list(owner.authUserId, world.orgId)).teams.filter(
      (other) => other.id === south,
    );
    expect(listed!.tutors.map((row) => row.profileId)).toEqual([tutor.profileId]);
  });

  it('lets only people who assign staff choose', async () => {
    await expect(
      teams.saveTutorTeams(lee.authUserId, tutor.profileId, {
        orgId: world.orgId,
        teamIds: [],
        expectedTeamIds: [south],
      }),
    ).rejects.toThrow('permission');
    expect(
      await teams.tutorTeams(lee.authUserId, tutor.profileId, world.orgId),
    ).toMatchObject({ canAssign: false, teamOptions: null });
  });

  it('puts a tutor who signs up on the team for new tutors, once', async () => {
    const before = await world.person('educator', { name: 'Ola' });
    expect(
      await teams.saveNewTutorTeam(owner.authUserId, {
        orgId: world.orgId,
        teamId: north,
      }),
    ).toEqual({ teamId: north });
    expect((await teams.list(owner.authUserId, world.orgId)).newTutorTeamId).toBe(north);
    const homesOf = (profileId: string) =>
      world.rows('staff_team_tutors', {
        org_id: world.orgId,
        tutor_profile_id: profileId,
      });
    const assign = (profileId: string) =>
      world.service.rpc('assign_default_tutor_team', {
        p_org_id: world.orgId,
        p_tutor_profile_id: profileId,
      });

    const fresh = await world.person('educator', { name: 'Pia' });
    expect((await assign(fresh.profileId)).data).toEqual([
      { team_id: north, team_name: 'North pod' },
    ]);
    expect(await homesOf(fresh.profileId)).toMatchObject([{ team_id: north }]);
    // Again: nothing more.
    expect((await assign(fresh.profileId)).data).toEqual([]);
    // A tutor who was there before the choice is left alone.
    expect((await assign(before.profileId)).data).toEqual([]);
    // Nor one who has had a home team.
    expect((await assign(tutor.profileId)).data).toEqual([]);

    // Archiving the team clears the choice.
    const spare = await team('Spare pod');
    await teams.saveNewTutorTeam(owner.authUserId, { orgId: world.orgId, teamId: spare });
    await teams.archive(owner.authUserId, spare, world.orgId);
    expect((await teams.list(owner.authUserId, world.orgId)).newTutorTeamId).toBeNull();
    const later = await world.person('educator', { name: 'Quin' });
    expect((await assign(later.profileId)).data).toEqual([]);
  }, 60_000);
});
