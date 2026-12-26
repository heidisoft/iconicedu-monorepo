import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { NotificationPreferencesService } from '../notification-preferences/notification-preferences.service';
import { ProfileViewsService } from './profile-views.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * `POST /profiles/views` (ADR-038 phase 4c) against the local database. It reads
 * with the reader's session, so row-level security decides who comes back.
 */
describeLive('profile views (live)', () => {
  let world: LiveConversations;
  let parent: Person;
  let child: Person;
  let tutor: Person;
  const service = new ProfileViewsService(new NotificationPreferencesService());

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    parent = await world.person('guardian', { name: 'Views Parent' });
    child = await world.person('child', { name: 'Views Child' });
    tutor = await world.person('educator', { name: 'Views Tutor' });
    await world.family([parent], [child]);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('builds the people a parent can see, each with its kind', async () => {
    const views = await service.byIds(parent.token, {
      profileIds: [parent.profileId, child.profileId, tutor.profileId],
      orgId: world.orgId,
    });
    expect(views.map((view) => [view.ids.id, view.kind])).toEqual([
      [parent.profileId, 'guardian'],
      [child.profileId, 'child'],
      [tutor.profileId, 'educator'],
    ]);
    const own = views[0] as { children: { items: Array<{ ids: { id: string } }> } };
    expect(own.children.items.map((item) => item.ids.id)).toEqual([child.profileId]);
  });

  it('returns nothing from another workspace', async () => {
    const views = await service.byIds(parent.token, {
      profileIds: [tutor.profileId],
      orgId: '00000000-0000-4000-8000-000000000000',
    });
    expect(views).toEqual([]);
  });
});
