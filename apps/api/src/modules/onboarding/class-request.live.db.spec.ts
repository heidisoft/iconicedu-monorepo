import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { MessagesService } from '../messages/messages.service';
import { SubjectCatalogService } from '../subject-catalog/subject-catalog.service';
import { ClassRequestService } from './class-request.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * The joined class request (ADR-038 phase 3d) against the local database: the
 * channel, its members and the posted request, through the real messages service.
 */
describeLive('class requests (live)', () => {
  let world: LiveConversations;
  let parent: Person, child: Person, staff: Person;
  const service = new ClassRequestService(
    new MessagesService(),
    new SubjectCatalogService(),
  );
  const body = {
    requestIntent: 'ongoing-tutoring',
    subjects: ['Math'],
    learningGoals: 'Fractions',
  };

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [parent, child, staff] = await Promise.all([
      world.person('guardian', { name: 'Live Parent' }),
      world.person('child', { name: 'Live Child' }),
      world.person('staff', { name: 'Live Staff' }),
    ]);
    await world.family([parent], [child]);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('opens one request channel for the family and staff, and posts each request in it', async () => {
    const first = await service.submit(parent.authUserId, parent.token, {
      ...body,
      orgId: world.orgId,
      requesterProfileId: parent.profileId,
      studentProfileIds: [child.profileId],
    });
    const members = await world.rows('channel_members', { channel_id: first.channelId });
    expect(members.map((row) => row.profile_id).sort()).toEqual(
      [parent.profileId, staff.profileId].sort(),
    );
    const [channel] = await world.rows('channels', { id: first.channelId });
    expect(channel).toMatchObject({ visibility: 'private', purpose: 'chass-requests' });

    const second = await service.submit(parent.authUserId, parent.token, {
      ...body,
      orgId: world.orgId,
      requesterProfileId: parent.profileId,
      studentProfileIds: [child.profileId],
    });
    expect(second.channelId).toBe(first.channelId);
    const messages = await world.rows('messages', { channel_id: first.channelId });
    expect(messages).toHaveLength(2);
    expect(messages.every((row) => row.sender_profile_id === parent.profileId)).toBe(
      true,
    );
    const [text] = await world.rows('message_text', { message_id: messages[0].id });
    expect((text.payload as { text: string }).text).toContain('Student(s): Live Child');
  });

  it('lets the parent act as their child, and refuses staff', async () => {
    const asChild = await service.submit(parent.authUserId, parent.token, {
      ...body,
      orgId: world.orgId,
      requesterProfileId: child.profileId,
      studentProfileIds: [child.profileId],
    });
    const [channel] = await world.rows('channels', { id: asChild.channelId });
    expect(channel.created_by_profile_id).toBe(child.profileId);

    await expect(
      service.submit(staff.authUserId, staff.token, {
        ...body,
        orgId: world.orgId,
        requesterProfileId: staff.profileId,
        studentProfileIds: [child.profileId],
      }),
    ).rejects.toThrow('Only parents and students can request classes.');
  });

  it('works from mobile without the workspace or profile', async () => {
    const result = await service.submit(parent.authUserId, parent.token, {
      ...body,
      studentProfileIds: [child.profileId],
    });
    expect(result.success).toBe(true);
  });
});
