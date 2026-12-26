import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { AdminClassroomsReadService } from './admin-classrooms-read.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * ADR-037 step 2: people see the classrooms they are in, or that their role or a team
 * lets them see, and nobody changes them except through the API.
 */
describeLive('classroom access (live)', () => {
  let world: LiveConversations;
  let owner: Person, sam: Person, rae: Person, tutor: Person, mum: Person, child: Person;
  let ours: { spaceId: string; channelId: string };
  let theirs: { spaceId: string; channelId: string };
  let ourSchedule: string, theirSchedule: string;
  let reads: AdminClassroomsReadService;

  const as = (person: Person): SupabaseClient =>
    createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${person.token}` } },
    });
  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const seen = async (person: Person, table: string, column = 'id') => {
    const { data, error } = await as(person)
      .from(table)
      .select(column)
      .eq('org_id', world.orgId);
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown as Array<Record<string, string>>)
      .map((row) => row[column])
      .sort();
  };
  const schedule = async (spaceId: string) => {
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

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    reads = new AdminClassroomsReadService(new SchedulesService());
    [owner, sam, rae, tutor, mum, child] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('educator', { name: 'Tia' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child'),
    ]);
    // A tutor, as signup makes them.
    must(
      await world.service.from('user_roles').insert({
        org_id: world.orgId,
        account_id: tutor.accountId,
        role_key: 'educator',
      }),
    );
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
    const { data: team } = must(
      await world.service
        .from('staff_teams')
        .insert({
          org_id: world.orgId,
          name: 'North pod',
          kind: 'home',
          permissions: ['classrooms.view'],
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
      await world.service.from('staff_team_classrooms').insert({
        org_id: world.orgId,
        team_id: team!.id,
        learning_space_id: ours.spaceId,
      }),
    );
    [ourSchedule, theirSchedule] = await Promise.all([
      schedule(ours.spaceId),
      schedule(theirs.spaceId),
    ]);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('lets each person read the classrooms they are in or may see, and no others', async () => {
    const both = [ours.spaceId, theirs.spaceId].sort();
    expect(await seen(owner, 'learning_spaces')).toEqual(both);
    expect(await seen(mum, 'learning_spaces')).toEqual(both);
    // A tutor sees only where they teach; before, every classroom.
    expect(await seen(tutor, 'learning_spaces')).toEqual([ours.spaceId]);
    // Through the team.
    expect(await seen(sam, 'learning_spaces')).toEqual([ours.spaceId]);
    expect(await seen(rae, 'learning_spaces')).toEqual([]);
    expect(
      await seen(sam, 'learning_space_participants', 'learning_space_id').then((ids) => [
        ...new Set(ids),
      ]),
    ).toEqual([ours.spaceId]);
    expect(await seen(rae, 'learning_space_channels', 'channel_id')).toEqual([]);
  });

  it('follows a schedule to its classroom', async () => {
    expect(await seen(owner, 'class_schedules')).toEqual(
      [ourSchedule, theirSchedule].sort(),
    );
    expect(await seen(sam, 'class_schedules')).toEqual([ourSchedule]);
    expect(await seen(rae, 'class_schedules')).toEqual([]);
  });

  it('lets nobody change classrooms or schedules directly', async () => {
    for (const person of [owner, tutor, sam]) {
      const insert = await as(person).from('learning_spaces').insert({
        org_id: world.orgId,
        kind: 'small_group',
        status: 'active',
        title: 'Made directly',
      });
      expect(insert.error?.code).toBe('42501');
      const update = await as(person)
        .from('learning_spaces')
        .update({ title: 'Renamed directly' })
        .eq('id', ours.spaceId);
      expect(update.error?.code).toBe('42501');
      const removed = await as(person)
        .from('class_schedules')
        .delete()
        .eq('id', ourSchedule);
      expect(removed.error?.code).toBe('42501');
    }
    const { data } = await world.service
      .from('learning_spaces')
      .select('title')
      .eq('id', ours.spaceId)
      .single<{ title: string }>();
    expect(data?.title).toBe('Class');
  });

  it('lists and opens only the classrooms the person may see in the admin pages', async () => {
    const titles = async (person: Person) =>
      (await reads.list(person.authUserId, world.orgId))
        .map((item) => item.classroom.id)
        .sort();
    expect(await titles(owner)).toEqual([ours.spaceId, theirs.spaceId].sort());
    expect(await titles(sam)).toEqual([ours.spaceId]);
    await expect(reads.list(rae.authUserId, world.orgId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const [item] = await reads.list(sam.authUserId, world.orgId);
    expect(item).toMatchObject({
      primaryChannelId: ours.channelId,
      schedules: [expect.objectContaining({ id: ourSchedule })],
    });
    expect(item!.participantProfileIds.sort()).toEqual(
      [mum.profileId, child.profileId, tutor.profileId].sort(),
    );
    // Names and photos come with the list (ADR-038 4f), so the web reads no profiles.
    expect(item!.participants.map((person) => person.id).sort()).toEqual(
      [mum.profileId, child.profileId, tutor.profileId].sort(),
    );
    expect(
      item!.participants.find((person) => person.id === tutor.profileId),
    ).toMatchObject({ displayName: 'Tia', kind: 'educator' });

    const detail = await reads.detail(
      sam.authUserId,
      sam.token,
      world.orgId,
      ours.spaceId,
    );
    expect(detail.primaryChannelId).toBe(ours.channelId);
    expect(detail.context.schedules.map((row) => row.id)).toEqual([ourSchedule]);
    expect(detail.context.channel).not.toBeNull();
    await expect(
      reads.detail(sam.authUserId, sam.token, world.orgId, theirs.spaceId),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('never hands over another classroom’s channel through the edit context', async () => {
    const context = await new SchedulesService().getLearningSpaceEditContext(sam.token, {
      orgId: world.orgId,
      learningSpaceId: ours.spaceId,
      channelId: theirs.channelId,
    });
    expect(context.channel).toBeNull();
  });
});
