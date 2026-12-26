import { randomUUID } from 'node:crypto';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { inStaffListView } from '@iconicedu/shared-types';
import { SupportService } from '@iconicedu/api/modules/support/support.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffAssignmentsService } from './staff-assignments.service';
import { StaffWorkService } from './staff-work.service';

const mockFlag = jest.fn(async () => true);
jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: () => mockFlag(),
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('what staff look after (live)', () => {
  let world: LiveConversations, elsewhere: LiveConversations;
  let prisma: PrismaClient;
  let work: StaffWorkService;
  let owner: Person, admin: Person, staff: Person, parent: Person, otherParent: Person;
  let stranger: Person;
  let family: string, otherFamily: string;
  let classroom: { spaceId: string; channelId: string };
  let archived: { spaceId: string; channelId: string };

  const assign = (target: Record<string, string>, lead: Person | null, team: Person[]) =>
    new StaffAssignmentsService().save(owner.authUserId, {
      orgId: world.orgId,
      ...target,
      leadProfileId: lead?.profileId ?? null,
      teamProfileIds: team.map((person) => person.profileId),
      version: '',
    });
  const ask = async (who: Person, category: string, assignee: Person | null = null) => {
    const channelId = await world.channel([]);
    const id = randomUUID();
    const { error } = await world.service.from('support_requests').insert({
      id,
      org_id: world.orgId,
      channel_id: channelId,
      requester_profile_id: who.profileId,
      category,
      status: 'open',
      assignee_profile_id: assignee?.profileId ?? null,
    });
    if (error) throw new Error(error.message);
    return id;
  };

  beforeAll(async () => {
    world = new LiveConversations();
    elsewhere = new LiveConversations();
    await Promise.all([world.start(), elsewhere.start()]);
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    work = new StaffWorkService(prisma as PrismaService);
    let child: Person, otherChild: Person;
    [owner, admin, staff, parent, otherParent, child, otherChild, stranger] =
      await Promise.all([
        world.person('staff', { role: 'owner', name: 'Olive' }),
        world.person('staff', { role: 'admin', name: 'Ada' }),
        world.person('staff', { role: 'staff', name: 'Sam' }),
        world.person('guardian', { name: 'Pat' }),
        world.person('guardian', { name: 'Kim' }),
        world.person('child'),
        world.person('child'),
        elsewhere.person('staff', { role: 'owner' }),
      ]);
    family = await world.family([parent], [child]);
    otherFamily = await world.family([otherParent], [otherChild]);
    classroom = await world.classroom([child]);
    archived = await world.classroom([otherChild]);
    await assign({ familyId: family }, staff, [admin]);
    await assign({ familyId: otherFamily }, admin, []);
    await assign({ learningSpaceId: classroom.spaceId }, admin, [staff]);
    await assign({ learningSpaceId: archived.spaceId }, staff, []);
    await world.service
      .from('learning_spaces')
      .update({ status: 'archived' })
      .eq('id', archived.spaceId);
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
    await elsewhere?.stop();
  }, 60_000);
  beforeEach(() => mockFlag.mockResolvedValue(true));

  const summary = async (who: Person, kind = 'family') =>
    new Map(
      (await work.summary(who.authUserId, { orgId: world.orgId, kind })).targets.map(
        (target) => [target.targetId, target],
      ),
    );

  it('names each lead, and the reader’s own part', async () => {
    const seen = await summary(staff);
    expect(seen.get(family)).toMatchObject({
      lead: { displayName: 'Sam', active: true },
      mine: 'lead',
    });
    expect(seen.get(otherFamily)).toMatchObject({
      lead: { displayName: 'Ada' },
      mine: null,
    });
    expect((await summary(admin)).get(family)).toMatchObject({
      lead: { displayName: 'Sam' },
      mine: 'team',
    });
    expect((await summary(staff, 'classroom')).get(classroom.spaceId)).toMatchObject({
      lead: { displayName: 'Ada' },
      mine: 'team',
    });
  });

  it('lists someone’s families and classrooms, without archived ones', async () => {
    const mine = await work.mine(staff.authUserId, world.orgId);
    expect(mine.families).toEqual([
      {
        familyId: family,
        displayName: 'Family',
        role: 'lead',
        guardians: [{ accountId: parent.accountId, displayName: 'Pat' }],
      },
    ]);
    expect(mine.classrooms).toEqual([
      {
        learningSpaceId: classroom.spaceId,
        title: 'Class',
        subject: null,
        role: 'team',
        channelId: classroom.channelId,
        teams: [],
      },
    ]);
  });

  it('leaves out a classroom’s conversation when the reader can’t open it', async () => {
    // Admins don't read every channel, and Ada isn't in this one.
    const { classrooms } = await work.mine(admin.authUserId, world.orgId);
    expect(classrooms).toEqual([
      expect.objectContaining({ learningSpaceId: classroom.spaceId, channelId: null }),
    ]);
  });

  it('counts only open requests they own and may see', async () => {
    await ask(parent, 'billing', staff);
    await ask(parent, 'general');
    await ask(parent, 'confidential', staff);
    expect((await work.mine(staff.authUserId, world.orgId)).openRequests).toBe(1);
    // Ada doesn't answer support.
    expect((await work.mine(admin.authUserId, world.orgId)).openRequests).toBeNull();
  });

  it('opens one family’s support requests, and only that family’s', async () => {
    const theirs = await ask(otherParent, 'general');
    const support = new SupportService();
    const queue = (who: Person, familyId: string) =>
      support.queue(who.authUserId, world.orgId, 'open', familyId);
    const result = await queue(staff, otherFamily);
    expect(result.requests.map((request) => request.id)).toEqual([theirs]);
    expect(result.counts.open).toBe(1);
    // Confidential ones stay hidden, and don't count.
    expect((await queue(staff, family)).counts.open).toBe(2);
    expect((await queue(owner, family)).counts.open).toBe(3);
    expect((await queue(staff, randomUUID())).requests).toEqual([]);
  });

  it('shows what another person looks after, to people who can see users', async () => {
    const person = (reader: Person, accountId: string) =>
      work.person(reader.authUserId, { orgId: world.orgId, accountId });
    const seen = await person(owner, staff.accountId);
    expect(seen.families).toHaveLength(1);
    expect(seen.classrooms).toHaveLength(1);
    await expect(person(owner, stranger.accountId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(person(parent, staff.accountId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('refuses people who aren’t staff here', async () => {
    for (const who of [parent, stranger]) {
      await expect(work.mine(who.authUserId, world.orgId)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(summary(who)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('shows nothing the reader’s role doesn’t', async () => {
    const { error } = await world.service.from('org_builtin_role_permissions').insert({
      org_id: world.orgId,
      role_key: 'staff',
      permissions: ['classrooms.view'],
    });
    expect(error).toBeNull();
    const mine = await work.mine(staff.authUserId, world.orgId);
    expect(mine.families).toBeNull();
    expect(mine.classrooms).toEqual([expect.objectContaining({ channelId: null })]);
    expect(mine.openRequests).toBeNull();
    await expect(summary(staff)).rejects.toBeInstanceOf(ForbiddenException);
    await world.service
      .from('org_builtin_role_permissions')
      .delete()
      .eq('org_id', world.orgId);
  });

  it('shows a team’s families and classrooms when the view comes from a team', async () => {
    // Sam's role keeps no view of people, classrooms or support; a team gives them.
    expect(
      (
        await world.service.from('org_builtin_role_permissions').insert({
          org_id: world.orgId,
          role_key: 'staff',
          permissions: ['sessions.host'],
        })
      ).error,
    ).toBeNull();
    const { data: team, error } = await world.service
      .from('staff_teams')
      .insert({
        org_id: world.orgId,
        name: 'Pod',
        kind: 'home',
        permissions: ['users.view', 'classrooms.view', 'support.answer'],
      })
      .select('id')
      .single<{ id: string }>();
    expect(error).toBeNull();
    const looksAfter = async (table: string, row: Record<string, string>) =>
      expect(
        (
          await world.service
            .from(table)
            .insert({ org_id: world.orgId, team_id: team!.id, ...row })
        ).error,
      ).toBeNull();
    await looksAfter('staff_team_members', { staff_profile_id: staff.profileId });
    await looksAfter('staff_team_classrooms', { learning_space_id: classroom.spaceId });
    await looksAfter('staff_team_families', { family_id: otherFamily });

    // Sam leads Pat's family, which the team doesn't look after yet.
    let mine = await work.mine(staff.authUserId, world.orgId);
    expect(mine.families).toEqual([]);
    expect(mine.classrooms).toEqual([
      expect.objectContaining({ learningSpaceId: classroom.spaceId }),
    ]);
    // Sam's open billing question is from Pat, outside the team too.
    expect(mine.openRequests).toBe(0);

    await looksAfter('staff_team_families', { family_id: family });
    mine = await work.mine(staff.authUserId, world.orgId);
    expect(mine.families).toEqual([expect.objectContaining({ familyId: family })]);
    expect(mine.openRequests).toBe(1);

    await world.service.from('staff_teams').delete().eq('id', team!.id);
    await world.service
      .from('org_builtin_role_permissions')
      .delete()
      .eq('org_id', world.orgId);
  });

  it('counts a suspended lead as none', async () => {
    await world.service
      .from('accounts')
      .update({ status: 'suspended' })
      .eq('id', staff.accountId);
    const seen = await summary(owner);
    expect(seen.get(family)!.lead).toMatchObject({ displayName: 'Sam', active: false });
    expect(inStaffListView(seen.get(family), 'needs-lead')).toBe(true);
    expect(inStaffListView(seen.get(otherFamily), 'needs-lead')).toBe(false);
  });

  it('is refused while the flag is off', async () => {
    mockFlag.mockResolvedValue(false);
    await expect(work.mine(owner.authUserId, world.orgId)).rejects.toThrow(
      /not available/,
    );
    await expect(summary(owner)).rejects.toThrow(/not available/);
  });
});
