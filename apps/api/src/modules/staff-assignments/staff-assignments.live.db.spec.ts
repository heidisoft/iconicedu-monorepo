import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { suggestFamilyLead } from '@iconicedu/shared-types';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { AuditService } from '@iconicedu/api/modules/audit/audit.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffAssignmentsService } from './staff-assignments.service';

const mockFlag = jest.fn(async () => true);
jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: () => mockFlag(),
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('dedicated staff (live)', () => {
  let world: LiveConversations, elsewhere: LiveConversations;
  let owner: Person, admin: Person, staff: Person, parent: Person;
  let familyId: string, farFamilyId: string, learningSpaceId: string;
  const service = new StaffAssignmentsService();

  beforeAll(async () => {
    world = new LiveConversations();
    elsewhere = new LiveConversations();
    await Promise.all([world.start(), elsewhere.start()]);
    let child: Person, farParent: Person, farChild: Person;
    [owner, admin, staff, parent, child, farParent, farChild] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('guardian'),
      world.person('child'),
      elsewhere.person('guardian'),
      elsewhere.person('child'),
    ]);
    familyId = await world.family([parent], [child]);
    farFamilyId = await elsewhere.family([farParent], [farChild]);
    learningSpaceId = (await world.classroom([child])).spaceId;
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
    await elsewhere?.stop();
  }, 60_000);
  beforeEach(() => mockFlag.mockResolvedValue(true));

  const list = (who: Person, target: Record<string, string> = { familyId }) =>
    service.list(who.authUserId, { orgId: world.orgId, ...target });
  const save = (
    who: Person,
    lead: Person | null,
    team: Person[],
    version: string,
    target: Record<string, string> = { familyId },
  ) =>
    service.save(who.authUserId, {
      orgId: world.orgId,
      ...target,
      leadProfileId: lead?.profileId ?? null,
      teamProfileIds: team.map((person) => person.profileId),
      version,
    });
  const notices = (who: Person) =>
    world
      .rows('activity_events', {
        org_id: world.orgId,
        event_type: 'staff.assignment.added',
      })
      .then((rows) =>
        rows.filter((row) => (row.scope as { userId?: string }).userId === who.profileId),
      );

  it('offers owners, admins and staff, with what each can act on', async () => {
    const people = await service.candidates(admin.authUserId, world.orgId);
    expect(people.map((person) => person.displayName)).toEqual(['Ada', 'Olive', 'Sam']);
    // Admins don't answer support unless the organization says so.
    expect(people[0]!.permissions).toEqual(['classrooms.attendance']);
    expect(people[2]!.permissions).toContain('support.answer');
  });

  it('saves a lead and team that survive a reload, and tells each of them once', async () => {
    const empty = await list(admin);
    expect(empty).toEqual({
      staff: [],
      teams: [],
      // A family's own Staff dialog chooses its teams (ADR-036 §13); this org has none.
      teamOptions: [],
      version: '',
      canAssign: true,
      contactRule: null,
      organizationContactRule: 'support',
    });
    const saved = await save(admin, staff, [owner, admin], empty.version);
    expect(saved.staff.map((p) => [p.displayName, p.role, p.active])).toEqual([
      ['Sam', 'lead', true],
      ['Olive', 'team', true],
      ['Ada', 'team', true],
    ]);
    expect(await list(admin)).toEqual(saved);
    expect((await notices(staff)).map((n) => n.payload)).toEqual([
      expect.objectContaining({ role: 'lead', targetName: 'Family', familyId }),
    ]);
    expect(await notices(owner)).toHaveLength(1);
    // They did it themselves.
    expect(await notices(admin)).toHaveLength(0);

    // Saving again changes nothing and tells nobody.
    expect(await save(admin, staff, [owner, admin], saved.version)).toEqual(saved);
    expect(await notices(staff)).toHaveLength(1);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    const audit = await new AuditService(prisma as unknown as PrismaService)
      .listOrg(owner.authUserId, world.orgId, { category: 'staffing' })
      .finally(() => prisma.$disconnect());
    expect(audit.events.map((event) => event.summary)).toEqual([
      'Changed the dedicated staff of Family',
    ]);
  });

  it('refuses a save from an old view', async () => {
    await expect(save(owner, null, [], '')).rejects.toBeInstanceOf(ConflictException);
    expect((await list(owner)).staff).toHaveLength(3);
  });

  it('lets only one of two simultaneous saves win', async () => {
    const { version } = await list(owner, { learningSpaceId });
    const results = await Promise.allSettled([
      save(owner, staff, [], version, { learningSpaceId }),
      save(admin, admin, [], version, { learningSpaceId }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect((await list(owner, { learningSpaceId })).staff).toHaveLength(1);
  });

  it('says how many families each candidate leads and who is away, to suggest a lead', async () => {
    const byName = async () =>
      new Map(
        (await service.candidates(admin.authUserId, world.orgId)).map((person) => [
          person.displayName,
          person,
        ]),
      );
    let people = await byName();
    // Leading a classroom doesn't count.
    expect(people.get('Sam')).toMatchObject({ familiesLed: 1, awayUntil: null });
    expect(people.get('Olive')).toMatchObject({ familiesLed: 0, awayUntil: null });
    expect(suggestFamilyLead([...people.values()])?.displayName).toBe('Olive');

    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const { data: periodId, error } = await world.service.rpc('add_staff_away_period', {
      p_org_id: world.orgId,
      p_account_id: owner.accountId,
      p_starts_on: day(-1),
      p_ends_on: day(3),
      p_actor_account_id: owner.accountId,
    });
    expect(error).toBeNull();
    people = await byName();
    expect(people.get('Olive')?.awayUntil).toBe(day(3));
    expect(suggestFamilyLead([...people.values()])?.displayName).toBe('Sam');
    await world.service.rpc('remove_staff_away_period', {
      p_org_id: world.orgId,
      p_period_id: periodId,
      p_actor_account_id: owner.accountId,
    });
  });

  it('lets staff look but not change, and shows others nothing', async () => {
    const seen = await list(staff);
    expect(seen.canAssign).toBe(false);
    expect(seen.staff).toHaveLength(3);
    await expect(save(staff, staff, [], seen.version)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.candidates(staff.authUserId, world.orgId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(list(parent)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps to one organization, and to people who are its staff', async () => {
    await expect(list(owner, { familyId: farFamilyId })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      save(owner, staff, [], '', { familyId: farFamilyId }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const { version } = await list(owner);
    await expect(save(owner, parent, [], version)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('marks someone suspended as unable to act', async () => {
    await world.service
      .from('accounts')
      .update({ status: 'suspended' })
      .eq('id', staff.accountId);
    const { staff: people } = await list(owner);
    expect(people[0]).toMatchObject({
      displayName: 'Sam',
      active: false,
      permissions: [],
    });
  });

  it('is refused while the flag is off', async () => {
    mockFlag.mockResolvedValue(false);
    await expect(list(owner)).rejects.toThrow(/not available/);
  });
});
