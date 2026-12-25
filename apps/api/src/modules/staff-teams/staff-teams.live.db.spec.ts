import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffAssignmentsService } from '../staff-assignments/staff-assignments.service';
import { StaffWorkService } from '../staff-assignments/staff-work.service';
import { StaffTeamsService } from './staff-teams.service';

const mockFlag = jest.fn(async () => true);
jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: () => mockFlag(),
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('staff teams (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let teams: StaffTeamsService;
  let work: StaffWorkService;
  let owner: Person, admin: Person, sam: Person, rae: Person, parent: Person;
  let classroom: { spaceId: string; channelId: string };
  let other: { spaceId: string; channelId: string };

  const dedicated = async (spaceId: string) => {
    const { data, error } = await world.service.rpc('dedicated_staff', {
      _org_id: world.orgId,
      _learning_space_id: spaceId,
      _family_ids: [],
    });
    if (error) throw new Error(error.message);
    return (data as Array<{ staff_profile_id: string; role: string }>).map((row) => [
      row.staff_profile_id,
      row.role,
    ]);
  };
  const create = (members: Person[], spaces: string[], name = 'Maths support') =>
    teams.create(owner.authUserId, {
      orgId: world.orgId,
      name,
      description: 'Covers maths classes',
      memberProfileIds: members.map((person) => person.profileId),
      learningSpaceIds: spaces,
    });

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    teams = new StaffTeamsService(prisma as PrismaService);
    work = new StaffWorkService(prisma as PrismaService);
    let child: Person;
    [owner, admin, sam, rae, parent, child] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('guardian', { name: 'Pat' }),
      world.person('child'),
    ]);
    await world.family([parent], [child]);
    classroom = await world.classroom([child]);
    other = await world.classroom([]);
    // The classroom's own lead and team (ADR-029).
    await new StaffAssignmentsService().save(owner.authUserId, {
      orgId: world.orgId,
      learningSpaceId: classroom.spaceId,
      leadProfileId: admin.profileId,
      teamProfileIds: [rae.profileId],
      version: '',
    });
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);
  beforeEach(() => mockFlag.mockResolvedValue(true));

  it('makes a team’s members the team of every classroom it has', async () => {
    const team = await create([sam, rae, admin], [classroom.spaceId, other.spaceId]);
    expect(team).toMatchObject({
      name: 'Maths support',
      description: 'Covers maths classes',
      // By name.
      members: [
        expect.objectContaining({ displayName: 'Ada' }),
        expect.objectContaining({ displayName: 'Rae' }),
        expect.objectContaining({ displayName: 'Sam', active: true }),
      ],
      classrooms: expect.arrayContaining([
        expect.objectContaining({ learningSpaceId: classroom.spaceId }),
      ]),
    });

    // The lead first, then the classroom's own team, then the team's other members,
    // each person once.
    expect(await dedicated(classroom.spaceId)).toEqual([
      [admin.profileId, 'lead'],
      [rae.profileId, 'team'],
      [sam.profileId, 'team'],
    ]);
    expect(await dedicated(other.spaceId)).toEqual(
      expect.arrayContaining([
        [sam.profileId, 'team'],
        [rae.profileId, 'team'],
        [admin.profileId, 'team'],
      ]),
    );

    // Staff see the classrooms in Mine, with the team they have them through.
    const mine = await work.mine(sam.authUserId, world.orgId);
    expect(mine.classrooms).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          learningSpaceId: classroom.spaceId,
          role: 'team',
          teams: ['Maths support'],
        }),
      ]),
    );
    // Someone assigned directly keeps that, with no team named.
    const raes = await work.mine(rae.authUserId, world.orgId);
    expect(
      raes.classrooms?.find((row) => row.learningSpaceId === classroom.spaceId),
    ).toMatchObject({ role: 'team', teams: [] });
    const summary = await work.summary(sam.authUserId, {
      orgId: world.orgId,
      kind: 'classroom',
    });
    expect(
      summary.targets.find((target) => target.targetId === other.spaceId),
    ).toMatchObject({ mine: 'team' });

    // The classroom's Dedicated staff tab names its teams.
    const staff = await new StaffAssignmentsService().list(owner.authUserId, {
      orgId: world.orgId,
      learningSpaceId: classroom.spaceId,
    });
    expect(staff.teams).toEqual([{ id: team.id, name: 'Maths support', memberCount: 3 }]);

    await teams.archive(owner.authUserId, team.id, world.orgId);
    expect(await dedicated(other.spaceId)).toEqual([]);
  });

  it('changes members and classrooms in one save, refusing a stale one', async () => {
    const team = await create([sam], [other.spaceId], 'Weekend desk');
    const saved = await teams.update(owner.authUserId, team.id, {
      orgId: world.orgId,
      name: 'Weekend help desk',
      description: null,
      memberProfileIds: [rae.profileId],
      learningSpaceIds: [other.spaceId],
      version: team.version,
    });
    expect(saved.members.map((member) => member.displayName)).toEqual(['Rae']);
    expect(await dedicated(other.spaceId)).toEqual([[rae.profileId, 'team']]);
    // Sam's row ended rather than going, so there is a history.
    expect(
      await prisma.staffTeamMember.count({
        where: { teamId: team.id, staffProfileId: sam.profileId, endedAt: { not: null } },
      }),
    ).toBe(1);

    await expect(
      teams.update(owner.authUserId, team.id, {
        orgId: world.orgId,
        name: 'Weekend help desk',
        description: null,
        memberProfileIds: [],
        learningSpaceIds: [],
        version: team.version,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const actions = await prisma.auditEvent.findMany({
      where: { orgId: world.orgId, targetId: team.id },
      select: { action: true },
      orderBy: { occurredAt: 'asc' },
    });
    expect(actions.map((row) => row.action)).toEqual([
      'staff_team.created',
      'staff_team.updated',
    ]);
    await teams.archive(owner.authUserId, team.id, world.orgId);
  });

  it('refuses a duplicate name, people who aren’t staff and other organizations’ classrooms', async () => {
    const team = await create([sam], [], 'Science');
    await expect(create([], [], ' science ')).rejects.toBeInstanceOf(ConflictException);
    await expect(create([parent], [], 'Parents')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      create([], ['00000000-0000-4000-8000-000000000000'], 'Nowhere'),
    ).rejects.toBeInstanceOf(NotFoundException);
    // Archiving frees the name.
    await teams.archive(owner.authUserId, team.id, world.orgId);
    const again = await create([], [], 'Science');
    await teams.archive(owner.authUserId, again.id, world.orgId);
  });

  it('needs staff.assign to change teams, and ends a leaver’s membership', async () => {
    await expect(create([sam], [], 'Not allowed').then(() => undefined)).resolves.toBe(
      undefined,
    );
    const [team] = (await teams.list(owner.authUserId, world.orgId)).teams.filter(
      (row) => row.name === 'Not allowed',
    );
    await expect(
      teams.create(sam.authUserId, {
        orgId: world.orgId,
        name: 'Mine',
        description: null,
        memberProfileIds: [],
        learningSpaceIds: [],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Sam stops being staff: their membership ends with their other work.
    await world.service
      .from('user_roles')
      .update({ deleted_at: new Date().toISOString() })
      .eq('org_id', world.orgId)
      .eq('account_id', sam.accountId);
    expect(
      await prisma.staffTeamMember.count({
        where: { teamId: team!.id, endedAt: null },
      }),
    ).toBe(0);

    mockFlag.mockResolvedValue(false);
    await expect(teams.list(owner.authUserId, world.orgId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('chooses a classroom’s teams from the classroom, refusing a stale save', async () => {
    const one = await create([rae], [], 'Room desk');
    const two = await create([admin], [other.spaceId], 'Second desk');
    const staff = new StaffAssignmentsService();
    const before = await staff.list(owner.authUserId, {
      orgId: world.orgId,
      learningSpaceId: other.spaceId,
    });
    expect(before.teams.map((row) => row.id)).toEqual([two.id]);
    expect(before.teamOptions?.map((row) => row.name)).toEqual(
      expect.arrayContaining(['Room desk', 'Second desk']),
    );

    const saved = await teams.saveClassroomTeams(owner.authUserId, other.spaceId, {
      orgId: world.orgId,
      teamIds: [one.id],
      expectedTeamIds: [two.id],
    });
    expect(saved).toEqual([{ id: one.id, name: 'Room desk', memberCount: 1 }]);
    expect(await dedicated(other.spaceId)).toEqual([[rae.profileId, 'team']]);
    // Each team changed has a new version and an audit entry.
    const [stale] = (await teams.list(owner.authUserId, world.orgId)).teams.filter(
      (row) => row.id === two.id,
    );
    expect(stale!.version).not.toBe(two.version);
    expect(
      await prisma.auditEvent.count({
        where: { targetId: one.id, action: 'staff_team.updated' },
      }),
    ).toBe(1);

    await expect(
      teams.saveClassroomTeams(owner.authUserId, other.spaceId, {
        orgId: world.orgId,
        teamIds: [],
        expectedTeamIds: [two.id],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      teams.saveClassroomTeams(sam.authUserId, other.spaceId, {
        orgId: world.orgId,
        teamIds: [],
        expectedTeamIds: [one.id],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // Someone who can't assign sees the teams, but isn't offered any.
    expect(
      (
        await staff.list(rae.authUserId, {
          orgId: world.orgId,
          learningSpaceId: other.spaceId,
        })
      ).teamOptions,
    ).toBeNull();
    await teams.archive(owner.authUserId, one.id, world.orgId);
    await teams.archive(owner.authUserId, two.id, world.orgId);
  });
});
