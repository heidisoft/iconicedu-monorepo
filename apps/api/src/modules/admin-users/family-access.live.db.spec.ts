import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { StaffAssignmentsService } from '@iconicedu/api/modules/staff-assignments/staff-assignments.service';
import { StaffWorkService } from '@iconicedu/api/modules/staff-assignments/staff-work.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { AdminUserDirectoryService } from './admin-user-directory.service';
import { parseAdminAccountUpdate } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';
import { AdminFamiliesService } from './admin-families.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * ADR-037 step 3a: a team that may view or edit users does so for the people in its
 * families and its tutors, and the database shows a family only to its own members and
 * to those who may view it.
 */
describeLive('family and people access (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let owner: Person, sam: Person, rae: Person, tia: Person;
  let mum: Person, kid: Person, dad: Person, kid2: Person;
  let ours: string, theirs: string;
  const directory = new AdminUserDirectoryService();
  const users = new AdminUsersService();
  const families = new AdminFamiliesService();

  const as = (person: Person): SupabaseClient =>
    createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${person.token}` } },
    });
  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const seen = async (person: Person, table: string, column: string) => {
    const { data, error } = await as(person)
      .from(table)
      .select(column)
      .eq('org_id', world.orgId);
    if (error) throw new Error(error.message);
    return [
      ...new Set(
        ((data ?? []) as unknown as Array<Record<string, string>>).map(
          (row) => row[column],
        ),
      ),
    ].sort();
  };
  const listed = async (person: Person) =>
    (
      await directory.list(person.authUserId, world.orgId, { page: 1, pageSize: 100 })
    ).rows
      .map((row) => row.id)
      .sort();
  const refused = async (work: Promise<unknown>) =>
    expect(
      await work.then(
        () => null,
        (error: unknown) => error,
      ),
    ).toBeInstanceOf(ForbiddenException);

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    [owner, sam, rae, tia, mum, kid, dad, kid2] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('educator', { name: 'Tia' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child', { name: 'Kid' }),
      world.person('guardian', { name: 'Dad' }),
      world.person('child', { name: 'Other kid' }),
    ]);
    // Staff who may do nothing with people from their role: only from a team.
    const { data: role } = must(
      await world.service
        .from('org_custom_roles')
        .insert({ org_id: world.orgId, name: 'Hosts', permissions: ['sessions.host'] })
        .select('id')
        .single<{ id: string }>(),
    );
    for (const person of [sam, rae])
      must(
        await world.service.from('org_member_custom_roles').insert({
          org_id: world.orgId,
          account_id: person.accountId,
          custom_role_id: role!.id,
        }),
      );
    ours = await world.family([mum], [kid]);
    theirs = await world.family([dad], [kid2]);
    const { data: team } = must(
      await world.service
        .from('staff_teams')
        .insert({
          org_id: world.orgId,
          name: 'North pod',
          kind: 'home',
          permissions: ['users.view', 'users.update'],
        })
        .select('id')
        .single<{ id: string }>(),
    );
    must(
      await world.service.from('staff_team_members').insert({
        org_id: world.orgId,
        team_id: team!.id,
        staff_profile_id: sam.profileId,
      }),
    );
    must(
      await world.service
        .from('staff_team_families')
        .insert({ org_id: world.orgId, team_id: team!.id, family_id: ours }),
    );
    must(
      await world.service.from('staff_team_tutors').insert({
        org_id: world.orgId,
        team_id: team!.id,
        tutor_profile_id: tia.profileId,
      }),
    );
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('lists everyone for the role, and only the team’s families and tutors for a member', async () => {
    const everyone = await listed(owner);
    expect(everyone).toEqual(
      expect.arrayContaining([mum, kid, dad, kid2, tia, sam].map((p) => p.accountId)),
    );
    expect(await listed(sam)).toEqual(
      [mum, kid, tia].map((person) => person.accountId).sort(),
    );
    await refused(listed(rae));
  });

  it('says what the reader may do to one person', async () => {
    await expect(
      users.access(sam.authUserId, world.orgId, mum.accountId),
    ).resolves.toEqual({
      view: true,
      update: true,
      changeRole: false,
    });
    await expect(
      users.access(sam.authUserId, world.orgId, dad.accountId),
    ).resolves.toEqual({
      view: false,
      update: false,
      changeRole: false,
    });
    await expect(
      users.access(owner.authUserId, world.orgId, dad.accountId),
    ).resolves.toEqual({ view: true, update: true, changeRole: true });
  });

  it('loads a person’s page only for those who may view them, reading nothing otherwise', async () => {
    must(
      await world.service
        .from('child_profiles')
        .upsert(
          { profile_id: kid.profileId, org_id: world.orgId, school_name: 'Hill School' },
          { onConflict: 'profile_id' },
        ),
    );
    const forKid = await users.editor(sam.authUserId, world.orgId, kid.accountId);
    expect(forKid.access).toEqual({ view: true, update: true, changeRole: false });
    expect(forKid.account).toMatchObject({
      accountId: kid.accountId,
      orgId: world.orgId,
    });
    expect(forKid.profile).toMatchObject({ kind: 'child', schoolName: 'Hill School' });
    expect(forKid.profile?.ids.id).toBe(kid.profileId);

    const forTutor = await users.editor(sam.authUserId, world.orgId, tia.accountId);
    expect(forTutor.profile?.kind).toBe('educator');
    const forStaff = await users.editor(owner.authUserId, world.orgId, rae.accountId);
    expect(forStaff.profile?.kind).toBe('staff');
    expect(forStaff.access.changeRole).toBe(true);

    // Another family's parent: 404, as if they weren't there.
    await expect(
      users.editor(sam.authUserId, world.orgId, dad.accountId),
    ).rejects.toBeInstanceOf(NotFoundException);
    // Someone from another organization isn't found either.
    await expect(
      users.editor(owner.authUserId, world.orgId, '00000000-0000-4000-8000-000000000000'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets a member edit their families’ people, but not others or anyone’s role', async () => {
    const [account] = await prisma.$queryRaw<
      Array<{ primary_role: string | null; role_status: string | null }>
    >`select primary_role, role_status from public.accounts where id = ${mum.accountId}::uuid`;
    const edit = (person: Person, extra: Record<string, unknown> = {}) =>
      users.updateAccount(
        sam.authUserId,
        world.orgId,
        person.accountId,
        parseAdminAccountUpdate({
          email: '',
          displayName: 'Renamed',
          firstName: 'Re',
          lastName: 'Named',
          primaryRole: account?.primary_role ?? 'unassigned',
          roleStatus: account?.role_status ?? 'unassigned',
          ...extra,
        }),
      );
    // These people sign in, so they need their email back.
    const { data: mine } = must(
      await world.service
        .from('accounts')
        .select('email')
        .eq('id', mum.accountId)
        .single<{ email: string }>(),
    );
    await expect(edit(mum, { email: mine!.email })).resolves.toEqual({ success: true });
    await refused(edit(dad, { email: 'dad@example.invalid' }));
    await refused(
      edit(mum, { email: mine!.email, primaryRole: 'staff', roleStatus: 'active' }),
    );
  });

  it('shows a family only to its members and to those who may view it', async () => {
    expect(await seen(owner, 'families', 'id')).toEqual([ours, theirs].sort());
    expect(await seen(sam, 'families', 'id')).toEqual([ours]);
    expect(await seen(sam, 'family_links', 'family_id')).toEqual([ours]);
    expect(await seen(mum, 'families', 'id')).toEqual([ours]);
    expect(await seen(kid2, 'family_links', 'family_id')).toEqual([theirs]);
    expect(await seen(rae, 'families', 'id')).toEqual([]);
    expect(await seen(tia, 'families', 'id')).toEqual([]);
  });

  it('lists in the admin Families page only the families the reader may view', async () => {
    const list = async (person: Person) =>
      (await families.list(person.authUserId, person.token, world.orgId))
        .map((row) => row.familyId)
        .sort();
    expect(await list(owner)).toEqual([ours, theirs].sort());
    expect(await list(sam)).toEqual([ours]);
    await refused(list(rae));

    const [row] = await families.list(sam.authUserId, sam.token, world.orgId);
    expect(row!.guardians.map((person) => person.id)).toEqual([mum.accountId]);
    // Named from their profile (an earlier test renames Mum), not by account id.
    const { data: named } = await world.service
      .from('profiles')
      .select('display_name')
      .eq('id', mum.profileId)
      .single<{ display_name: string }>();
    expect(row!.guardians[0]!.name).toBe(named!.display_name);
    expect(row!.children.map((person) => person.label)).toEqual(['Kid']);
  });

  it('shows a member who looks after their families, and leads only theirs', async () => {
    const assignments = new StaffAssignmentsService();
    await expect(
      assignments.list(sam.authUserId, { orgId: world.orgId, familyId: ours }),
    ).resolves.toBeTruthy();
    await refused(
      assignments.list(sam.authUserId, { orgId: world.orgId, familyId: theirs }),
    );
    const work = new StaffWorkService(prisma as unknown as PrismaService);
    await expect(
      work.summary(sam.authUserId, { orgId: world.orgId, kind: 'family' }),
    ).resolves.toEqual({ targets: [] });
  });
});
