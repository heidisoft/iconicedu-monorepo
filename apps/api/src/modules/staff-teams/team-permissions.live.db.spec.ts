import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  type OrgPermissionKey,
  type StaffTeamSavePayload,
  type StaffTeamVM,
} from '@iconicedu/shared-types';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffTeamsService } from './staff-teams.service';
import { OrgRolesService } from '../org-roles/org-roles.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
const mockPublish = jest.fn(async (_event: Record<string, unknown>) => null);
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: (event: Record<string, unknown>) => mockPublish(event),
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-037 step 1: who may make teams, and nobody hands out what they don't hold. */
describeLive('team permissions (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let teams: StaffTeamsService;
  let owner: Person, admin: Person, assigner: Person, manager: Person, lead: Person;
  let sam: Person, rae: Person, mum: Person, child: Person;
  let family: string, classroom: string;

  const giveRole = async (
    person: Person,
    name: string,
    permissions: OrgPermissionKey[],
  ) => {
    const { data: role, error } = await world.service
      .from('org_custom_roles')
      .insert({ org_id: world.orgId, name, permissions })
      .select('id')
      .single<{ id: string }>();
    if (error) throw new Error(error.message);
    const given = await world.service.from('org_member_custom_roles').insert({
      org_id: world.orgId,
      account_id: person.accountId,
      custom_role_id: role.id,
    });
    if (given.error) throw new Error(given.error.message);
  };
  let made = 0;
  const create = (by: Person, extra: Partial<StaffTeamSavePayload> = {}) =>
    teams.create(by.authUserId, {
      orgId: world.orgId,
      name: `Team ${++made}`,
      description: null,
      memberProfileIds: [],
      learningSpaceIds: [],
      familyIds: [],
      tutorProfileIds: [],
      ...extra,
    });
  const update = (by: Person, team: StaffTeamVM, extra: Partial<StaffTeamSavePayload>) =>
    teams.update(by.authUserId, team.id, {
      orgId: world.orgId,
      name: team.name,
      description: team.description,
      memberProfileIds: team.members.map((member) => member.profileId),
      learningSpaceIds: team.classrooms.map((room) => room.learningSpaceId),
      familyIds: team.families.map((one) => one.familyId),
      tutorProfileIds: team.tutors.map((tutor) => tutor.profileId),
      version: team.version,
      ...extra,
    });
  const reread = async (team: StaffTeamVM) =>
    (await teams.list(owner.authUserId, world.orgId)).teams.find(
      (other) => other.id === team.id,
    )!;
  const refused = async (work: Promise<unknown>, message: RegExp) => {
    const error = await work.then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as Error).message).toMatch(message);
  };

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    teams = new StaffTeamsService(prisma as unknown as PrismaService);
    [owner, admin, assigner, manager, lead, sam, rae, mum, child] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'staff', name: 'Asa' }),
      world.person('staff', { role: 'staff', name: 'Max' }),
      world.person('staff', { role: 'staff', name: 'Lou' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child'),
    ]);
    await giveRole(assigner, 'Assigner', [
      'users.view',
      'staff.assign',
      'classrooms.view',
    ]);
    await giveRole(manager, 'Team maker', ['users.view', 'teams.manage']);
    await giveRole(lead, 'Pod lead', [
      'users.view',
      'teams.manage',
      'staff.assign',
      'classrooms.view',
      'classrooms.attendance',
    ]);
    family = await world.family([mum], [child]);
    classroom = (await world.classroom([mum, child])).spaceId;
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('stores a team’s kind and permissions, in the catalogue’s order, and records them', async () => {
    const team = await create(owner, {
      kind: 'scheduling',
      permissions: ['classrooms.schedule', 'classrooms.view'],
    });
    expect(team).toMatchObject({
      kind: 'scheduling',
      permissions: ['classrooms.view', 'classrooms.schedule'],
    });
    const plain = await create(owner);
    expect(plain).toMatchObject({ kind: 'custom', permissions: [] });
    const [created] = await prisma.auditEvent.findMany({
      where: { orgId: world.orgId, action: 'staff_team.created', targetId: team.id },
    });
    expect(created!.details).toMatchObject({
      kind: 'scheduling',
      permissions: 'classrooms.view, classrooms.schedule',
    });

    const changed = await update(owner, team, {
      kind: 'classroom_support',
      permissions: ['classrooms.view', 'classrooms.attendance'],
    });
    expect(changed).toMatchObject({ kind: 'classroom_support' });
    const [event] = await prisma.auditEvent.findMany({
      where: {
        orgId: world.orgId,
        action: 'staff_team.permissions_changed',
        targetId: team.id,
      },
    });
    expect(event!.details).toMatchObject({
      kind: 'classroom_support',
      previousKind: 'scheduling',
      added: 'classrooms.attendance',
      removed: 'classrooms.schedule',
    });
  });

  it('tells members, not the person saving, when their access through the team changes', async () => {
    const notices = () =>
      mockPublish.mock.calls
        .map(([event]) => event)
        .filter((event) => event.eventType === 'staff_team.access_changed')
        .map((event) => ({
          to: (event.scope as { userId: string }).userId,
          ...(event.payload as Record<string, unknown>),
        }));
    mockPublish.mockClear();
    const team = await create(owner, {
      permissions: ['classrooms.view'],
      memberProfileIds: [sam.profileId, owner.profileId],
    });
    expect(notices()).toEqual([
      {
        to: sam.profileId,
        teamName: team.name,
        gained: ['classrooms.view'],
        lost: [],
        looksAfterChanged: false,
      },
    ]);

    mockPublish.mockClear();
    const changed = await update(owner, await reread(team), {
      permissions: ['classrooms.view', 'classrooms.attendance'],
      memberProfileIds: [sam.profileId, rae.profileId, owner.profileId],
    });
    expect(notices()).toEqual([
      expect.objectContaining({ to: sam.profileId, gained: ['classrooms.attendance'] }),
      expect.objectContaining({
        to: rae.profileId,
        gained: ['classrooms.view', 'classrooms.attendance'],
      }),
    ]);

    mockPublish.mockClear();
    await update(owner, changed, { learningSpaceIds: [classroom] });
    expect(notices().map((notice) => [notice.to, notice.looksAfterChanged])).toEqual([
      [sam.profileId, true],
      [rae.profileId, true],
    ]);

    // The classroom's own Teams box changes what the team looks after too.
    mockPublish.mockClear();
    await teams.saveClassroomTeams(owner.authUserId, classroom, {
      orgId: world.orgId,
      teamIds: [],
      expectedTeamIds: [team.id],
    });
    expect(notices().map((notice) => [notice.to, notice.looksAfterChanged])).toEqual([
      [sam.profileId, true],
      [rae.profileId, true],
    ]);

    mockPublish.mockClear();
    await teams.archive(owner.authUserId, team.id, world.orgId);
    expect(notices().map((notice) => [notice.to, notice.lost])).toEqual([
      [sam.profileId, ['classrooms.view', 'classrooms.attendance']],
      [rae.profileId, ['classrooms.view', 'classrooms.attendance']],
    ]);
  });

  it('shows people who manage roles where each permission comes from', async () => {
    const team = await create(owner, {
      name: 'Scheduling pod',
      permissions: ['classrooms.view', 'classrooms.schedule'],
      memberProfileIds: [lead.profileId],
      learningSpaceIds: [classroom],
      familyIds: [family],
    });
    const roles = new OrgRolesService();
    const seen = await roles.memberAccess(admin.authUserId, world.orgId, lead.accountId);
    expect(seen).toMatchObject({
      accountId: lead.accountId,
      customRole: { name: 'Pod lead' },
      suspended: false,
    });
    const source = (key: OrgPermissionKey) =>
      seen.permissions.find((permission) => permission.key === key);
    // Their role gives it everywhere, so the team adds nothing to it.
    expect(source('classrooms.view')).toEqual({
      key: 'classrooms.view',
      fromRole: true,
      teams: [],
    });
    expect(source('classrooms.schedule')).toEqual({
      key: 'classrooms.schedule',
      fromRole: false,
      teams: [
        {
          teamId: team.id,
          name: 'Scheduling pod',
          classroomCount: 1,
          familyCount: 1,
          tutorCount: 0,
        },
      ],
    });
    expect(source('billing.view')).toBeUndefined();

    await refused(
      roles.memberAccess(lead.authUserId, world.orgId, lead.accountId),
      /permission/i,
    );
    await teams.archive(owner.authUserId, team.id, world.orgId);
    const after = await roles.memberAccess(admin.authUserId, world.orgId, lead.accountId);
    expect(after.permissions.some((permission) => permission.teams.length)).toBe(false);
  });

  it('only gives a team permissions that apply to one record', async () => {
    await expect(
      create(owner, { permissions: ['settings.general' as never] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // The database refuses it too, whoever writes the row.
    await expect(
      prisma.$executeRaw`
        update public.staff_teams set permissions = array['roles.manage']
         where org_id = ${world.orgId}::uuid`,
    ).rejects.toThrow(/staff_teams_permissions_check/);
  });

  it('needs teams.manage to make or staff a team, and staff.assign for what it looks after', async () => {
    const forAssigner = await teams.list(assigner.authUserId, world.orgId);
    expect(forAssigner).toMatchObject({
      canManage: false,
      canAssign: true,
      grantablePermissions: [],
    });
    await refused(create(assigner), /Manage teams/);

    const team = await create(manager);
    const forManager = await teams.list(manager.authUserId, world.orgId);
    expect(forManager).toMatchObject({ canManage: true, canAssign: false });
    expect(forManager.familyOptions).toBeNull();
    expect(forManager.grantablePermissions).toEqual(['users.view']);
    await refused(create(manager, { familyIds: [family] }), /Assign dedicated staff/);
    const staffed = await update(manager, team, { memberProfileIds: [sam.profileId] });
    await refused(
      update(manager, staffed, { familyIds: [family] }),
      /Assign dedicated staff/,
    );

    // The assigner changes what it looks after, but not who is on it or its name.
    const looked = await update(assigner, staffed, { familyIds: [family] });
    expect(looked.families.map((one) => one.familyId)).toEqual([family]);
    await refused(
      update(assigner, looked, { memberProfileIds: [sam.profileId, rae.profileId] }),
      /Manage teams/,
    );
    await refused(update(assigner, looked, { name: 'Renamed' }), /Manage teams/);
    await refused(
      teams.archive(assigner.authUserId, team.id, world.orgId),
      /Manage teams/,
    );
  });

  it('never lets someone hand out a permission they don’t hold', async () => {
    const forLead = await teams.list(lead.authUserId, world.orgId);
    expect(forLead.grantablePermissions).toEqual([
      'classrooms.view',
      'classrooms.attendance',
      'users.view',
    ]);
    const mine = await create(lead, {
      kind: 'classroom_support',
      permissions: ['classrooms.view', 'classrooms.attendance'],
      memberProfileIds: [sam.profileId],
      learningSpaceIds: [classroom],
    });
    expect(mine.permissions).toEqual(['classrooms.view', 'classrooms.attendance']);
    await refused(
      create(lead, { permissions: ['classrooms.schedule'] }),
      /You can’t give a team these permissions: it involves Change schedules/,
    );

    // A team that can change schedules, made by the owner.
    const scheduling = await create(owner, {
      kind: 'scheduling',
      permissions: ['classrooms.view', 'classrooms.schedule'],
      memberProfileIds: [sam.profileId],
    });
    await refused(
      update(lead, scheduling, { memberProfileIds: [sam.profileId, rae.profileId] }),
      /add people to this team/,
    );
    await refused(
      update(lead, scheduling, { learningSpaceIds: [classroom] }),
      /give this team more to look after/,
    );
    await refused(
      update(lead, scheduling, { permissions: ['classrooms.view'] }),
      /change what this team may do/,
    );
    await refused(
      teams.saveFamilyTeams(lead.authUserId, family, {
        orgId: world.orgId,
        teamIds: [scheduling.id],
        expectedTeamIds: (await teams.list(owner.authUserId, world.orgId)).teams
          .filter((team) => team.families.some((one) => one.familyId === family))
          .map((team) => team.id),
      }),
      new RegExp(`give ${scheduling.name} this family`),
    );
    await refused(
      teams.saveNewFamilyTeam(lead.authUserId, {
        orgId: world.orgId,
        teamId: scheduling.id,
      }),
      /make .* the team for new families/,
    );
    // Taking someone off, or renaming it, gives nothing.
    const smaller = await update(lead, scheduling, {
      name: 'Scheduling desk',
      memberProfileIds: [],
    });
    expect(smaller).toMatchObject({ name: 'Scheduling desk', members: [] });
  });

  it('keeps billing teams to owners', async () => {
    const forAdmin = await teams.list(admin.authUserId, world.orgId);
    expect(forAdmin.grantablePermissions).not.toContain('billing.view');
    await refused(
      create(admin, { kind: 'billing', permissions: ['users.view', 'billing.view'] }),
      /Only owners can give a team these permissions when billing permissions are involved/,
    );
    const billing = await create(owner, {
      kind: 'billing',
      permissions: ['users.view', 'billing.view', 'billing.operate'],
      memberProfileIds: [sam.profileId],
    });
    expect(
      (await teams.list(owner.authUserId, world.orgId)).grantablePermissions,
    ).toEqual(
      expect.arrayContaining(['billing.view', 'billing.operate', 'billing.refund']),
    );
    await refused(
      update(admin, billing, { memberProfileIds: [sam.profileId, rae.profileId] }),
      /Only owners can add people to this team/,
    );
    await refused(
      update(admin, billing, { memberProfileIds: [] }),
      /Only owners can take people off this team/,
    );
    await refused(
      teams.archive(admin.authUserId, billing.id, world.orgId),
      /Only owners can archive this team/,
    );
    const renamed = await update(admin, billing, { name: 'Billing desk' });
    expect(renamed.name).toBe('Billing desk');
    expect((await reread(billing)).members.map((member) => member.profileId)).toEqual([
      sam.profileId,
    ]);
    await teams.archive(owner.authUserId, billing.id, world.orgId);
  });
});
