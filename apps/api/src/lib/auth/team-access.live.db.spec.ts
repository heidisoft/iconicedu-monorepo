import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import type { OrgPermissionKey } from '@iconicedu/shared-types';
import { SessionCompletionsService } from '@iconicedu/api/modules/session-completions/session-completions.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { loadOrgAccess, requireOrgPermission } from './org-access';
import {
  holdsPermissionOn,
  permissionScope,
  requireOrgPermissionOn,
} from './team-access';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-037 step 2: a team's permissions hold only on what it looks after. */
describeLive('team permission checks (live)', () => {
  let world: LiveConversations;
  let owner: Person, sam: Person, rae: Person, mum: Person, child: Person, tutor: Person;
  let ours: { spaceId: string; channelId: string };
  let theirs: { spaceId: string; channelId: string };
  let team: string;
  let ourSchedule: string, theirSchedule: string, looseSchedule: string;

  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const schedule = async (spaceId: string | null) => {
    const id = randomUUID();
    must(
      await world.service.from('class_schedules').insert({
        id,
        org_id: world.orgId,
        title: 'Lesson',
        start_at: '2026-12-01T10:00:00Z',
        end_at: '2026-12-01T11:00:00Z',
        visibility: 'class-members',
        source_kind: 'class_session',
        source_learning_space_id: spaceId,
      }),
    );
    return id;
  };
  const completion = async (scheduleId: string, spaceId: string) =>
    must(
      await world.service.from('class_session_completions').insert({
        org_id: world.orgId,
        schedule_id: scheduleId,
        learning_space_id: spaceId,
        occurrence_key: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        session_end_at: new Date(Date.now() - 2 * 86_400_000 + 3_600_000).toISOString(),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        profile_id: child.profileId,
        role: 'child',
      }),
    );
  const holds = (who: Person, permission: OrgPermissionKey, spaceId: string) =>
    loadOrgAccess(who.authUserId, world.orgId).then((access) =>
      holdsPermissionOn(who.authUserId, access, permission, { classroomId: spaceId }),
    );

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [owner, sam, rae, mum, child, tutor] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child'),
      world.person('educator', { name: 'Tia' }),
    ]);
    // Sam's and Rae's role holds nothing about classrooms.
    const { data: role } = must(
      await world.service
        .from('org_custom_roles')
        .insert({ org_id: world.orgId, name: 'People only', permissions: ['users.view'] })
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
    ours = await world.classroom([mum, child, tutor]);
    theirs = await world.classroom([mum, child]);
    const { data: made } = must(
      await world.service
        .from('staff_teams')
        .insert({
          org_id: world.orgId,
          name: 'North pod',
          kind: 'home',
          permissions: [
            'classrooms.view',
            'classrooms.attendance',
            'classrooms.schedule',
          ],
        })
        .select('id')
        .single<{ id: string }>(),
    );
    team = made!.id;
    must(
      await world.service.from('staff_team_members').insert([
        { org_id: world.orgId, team_id: team, staff_profile_id: sam.profileId },
        // Not staff: a team can't make a parent staff.
        { org_id: world.orgId, team_id: team, staff_profile_id: mum.profileId },
      ]),
    );
    must(
      await world.service.from('staff_team_classrooms').insert({
        org_id: world.orgId,
        team_id: team,
        learning_space_id: ours.spaceId,
      }),
    );
    [ourSchedule, theirSchedule, looseSchedule] = await Promise.all([
      schedule(ours.spaceId),
      schedule(theirs.spaceId),
      schedule(null),
    ]);
    await completion(ourSchedule, ours.spaceId);
    await completion(theirSchedule, theirs.spaceId);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('lists what a person holds only through teams, apart from their role', async () => {
    const access = await loadOrgAccess(sam.authUserId, world.orgId);
    expect(access.permissions).toEqual(['users.view']);
    expect(access.teamPermissions).toEqual([
      'classrooms.view',
      'classrooms.schedule',
      'classrooms.attendance',
    ]);
    expect((await loadOrgAccess(rae.authUserId, world.orgId)).teamPermissions).toEqual(
      [],
    );
    expect((await loadOrgAccess(mum.authUserId, world.orgId)).teamPermissions).toEqual(
      [],
    );
  });

  it('holds a team’s permission on its classroom only, and only what the team grants', async () => {
    expect(await holds(sam, 'classrooms.attendance', ours.spaceId)).toBe(true);
    expect(await holds(sam, 'classrooms.attendance', theirs.spaceId)).toBe(false);
    expect(await holds(sam, 'classrooms.update', ours.spaceId)).toBe(false);
    expect(await holds(rae, 'classrooms.view', ours.spaceId)).toBe(false);
    // A parent on a team holds nothing through it.
    expect(await holds(mum, 'classrooms.view', ours.spaceId)).toBe(false);
    // The role still counts everywhere.
    expect(await holds(owner, 'classrooms.update', theirs.spaceId)).toBe(true);
  });

  it('follows schedules and channels to their classroom', async () => {
    const access = await loadOrgAccess(sam.authUserId, world.orgId);
    const on = (target: Parameters<typeof holdsPermissionOn>[3]) =>
      holdsPermissionOn(sam.authUserId, access, 'classrooms.schedule', target);
    expect(await on({ scheduleId: ourSchedule })).toBe(true);
    expect(await on({ scheduleId: theirSchedule })).toBe(false);
    expect(await on({ scheduleId: looseSchedule })).toBe(false);
    expect(await on({ channelId: ours.channelId })).toBe(true);
    expect(await on({ channelId: theirs.channelId })).toBe(false);
  });

  it('never lets a team open a check without a record', async () => {
    await expect(
      requireOrgPermission(sam.authUserId, world.orgId, 'classrooms.attendance'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      requireOrgPermissionOn(sam.authUserId, world.orgId, 'classrooms.attendance', {
        scheduleId: theirSchedule,
      }),
    ).rejects.toThrow('permission required');
  });

  it('scopes lists to the team’s classrooms', async () => {
    const access = await loadOrgAccess(sam.authUserId, world.orgId);
    expect(
      await permissionScope(sam.authUserId, access, 'classrooms.attendance', 'classroom'),
    ).toEqual({ all: false, ids: [ours.spaceId] });
    const ownerAccess = await loadOrgAccess(owner.authUserId, world.orgId);
    expect(
      await permissionScope(
        owner.authUserId,
        ownerAccess,
        'classrooms.view',
        'classroom',
      ),
    ).toEqual({ all: true });

    const sessions = new SessionCompletionsService();
    const seen = await sessions.listForAdmin(sam.authUserId, { orgId: world.orgId });
    expect(seen.map((row) => row.scheduleId)).toEqual([ourSchedule]);
    const all = await sessions.listForAdmin(owner.authUserId, { orgId: world.orgId });
    expect(all.map((row) => row.scheduleId).sort()).toEqual(
      [ourSchedule, theirSchedule].sort(),
    );
    const tutors = await sessions.listOrgRosterForAdmin(sam.authUserId, {
      orgId: world.orgId,
      kind: 'educator',
    });
    expect(tutors.map((row) => row.profileId)).toEqual([tutor.profileId]);
    await expect(
      sessions.listForAdmin(rae.authUserId, { orgId: world.orgId }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('gives nothing through teams while Dedicated staff & teams is off (ADR-040 §8)', async () => {
    await world.setAddOn('dedicated_staff', false);
    try {
      expect((await loadOrgAccess(sam.authUserId, world.orgId)).teamPermissions).toEqual(
        [],
      );
      expect(await holds(sam, 'classrooms.view', ours.spaceId)).toBe(false);
    } finally {
      await world.setAddOn('dedicated_staff', true);
    }
    expect(await holds(sam, 'classrooms.view', ours.spaceId)).toBe(true);
  });

  it('stops when the membership ends, the classroom leaves the team or the team is archived', async () => {
    const check = () => holds(sam, 'classrooms.view', ours.spaceId);
    const at = new Date().toISOString();
    must(
      await world.service
        .from('staff_team_members')
        .update({ ended_at: at })
        .eq('team_id', team)
        .eq('staff_profile_id', sam.profileId),
    );
    expect(await check()).toBe(false);
    expect((await loadOrgAccess(sam.authUserId, world.orgId)).teamPermissions).toEqual(
      [],
    );
    must(
      await world.service.from('staff_team_members').insert({
        org_id: world.orgId,
        team_id: team,
        staff_profile_id: sam.profileId,
      }),
    );
    expect(await check()).toBe(true);
    must(
      await world.service
        .from('staff_team_classrooms')
        .update({ ended_at: at })
        .eq('team_id', team),
    );
    expect(await check()).toBe(false);
    must(
      await world.service.from('staff_team_classrooms').insert({
        org_id: world.orgId,
        team_id: team,
        learning_space_id: ours.spaceId,
      }),
    );
    expect(await check()).toBe(true);
    must(
      await world.service.from('staff_teams').update({ archived_at: at }).eq('id', team),
    );
    expect(await check()).toBe(false);
  });
});
