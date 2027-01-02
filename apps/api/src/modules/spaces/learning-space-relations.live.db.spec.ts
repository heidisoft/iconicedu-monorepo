import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { LearningSpaceRelationsService } from './learning-space-relations.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * The classrooms behind web's sidebar and classroom page (ADR-038 phase 5d), against the
 * local database: the person's session reads them, so row-level security decides.
 */
describeLive('learning space relations (live)', () => {
  let world: LiveConversations;
  let tutor: Person, parent: Person, outsider: Person;
  let spaceId: string, channelId: string, scheduleId: string;
  const relations = new LearningSpaceRelationsService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [tutor, parent, outsider] = await Promise.all([
      world.person('educator', { name: 'Relations Tutor' }),
      world.person('guardian', { name: 'Relations Parent' }),
      world.person('guardian', { name: 'Relations Outsider' }),
    ]);
    ({ spaceId, channelId } = await world.classroom([tutor, parent]));
    const insertSchedule = async (startAt: string) => {
      const { data, error } = await world.service
        .from('class_schedules')
        .insert({
          org_id: world.orgId,
          title: 'Lesson',
          start_at: startAt,
          end_at: new Date(Date.parse(startAt) + 3_600_000).toISOString(),
          visibility: 'class-members',
          source_kind: 'class_session',
          source_learning_space_id: spaceId,
        })
        .select('id')
        .single<{ id: string }>();
      if (error) throw new Error(error.message);
      return data.id;
    };
    await insertSchedule('2020-01-01T10:00:00Z');
    const later = await insertSchedule(
      new Date(Date.now() + 14 * 86_400_000).toISOString(),
    );
    scheduleId = await insertSchedule(
      new Date(Date.now() + 7 * 86_400_000).toISOString(),
    );
    expect(later).not.toBe(scheduleId);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('gives a participant their classroom, its channel link and its people', async () => {
    const result = await relations.list(parent.token, world.orgId);

    expect(result.spaces.map((space) => space.id)).toEqual([spaceId]);
    expect(result.channels.map((link) => [link.channel_id, link.is_primary])).toEqual([
      [channelId, true],
    ]);
    expect(result.participants.map((row) => row.profile_id).sort()).toEqual(
      [tutor.profileId, parent.profileId].sort(),
    );
  });

  it('gives someone outside the class none of it', async () => {
    const result = await relations.list(outsider.token, world.orgId);
    expect(result).toEqual({ spaces: [], channels: [], participants: [] });
  });

  it('finds the classroom by its channel, with the next class still to come', async () => {
    const result = await relations.byChannel(tutor.token, world.orgId, channelId);

    expect(result?.space.id).toBe(spaceId);
    expect(result?.channels.map((link) => link.channel_id)).toEqual([channelId]);
    expect(result?.participants).toHaveLength(2);
    expect(result?.nextScheduleId).toBe(scheduleId);
  });

  it('finds nothing by the channel for someone outside the class', async () => {
    await expect(
      relations.byChannel(outsider.token, world.orgId, channelId),
    ).resolves.toBeNull();
  });
});
