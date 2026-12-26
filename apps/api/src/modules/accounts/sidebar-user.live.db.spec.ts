import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { NotificationPreferencesService } from '../notification-preferences/notification-preferences.service';
import { ProfileViewsService } from '../profiles/profile-views.service';
import { SidebarUserService } from './sidebar-user.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * The signed-in person's sidebar view (ADR-038 phase 4b) against the local
 * database. It reads with the person's session, so row-level security decides.
 */
describeLive('the signed-in person’s sidebar view (live)', () => {
  let world: LiveConversations;
  let parent: Person;
  let child: Person;
  let stranger: Person;
  const service = new SidebarUserService(
    new ProfileViewsService(new NotificationPreferencesService()),
  );
  const asUser = (person: Person) => ({ id: person.authUserId });

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    parent = await world.person('guardian', { name: 'Sidebar Parent' });
    child = await world.person('child', { name: 'Sidebar Child' });
    stranger = await world.person('child', { name: 'Sidebar Stranger' });
    await world.family([parent], [child]);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('shows a parent their own profile with their linked child', async () => {
    const view = await service.sidebarUser(asUser(parent), parent.token, {
      accountId: parent.accountId,
      profileId: parent.profileId,
    });
    expect(view.accountVM.ids).toEqual({ id: parent.accountId, orgId: world.orgId });
    expect(view.profileVM).toMatchObject({
      kind: 'guardian',
      ids: { id: parent.profileId },
    });
    const children = (
      view.profileVM as { children: { items: Array<{ ids: { id: string } }> } }
    ).children.items;
    expect(children.map((item) => item.ids.id)).toEqual([child.profileId]);
    expect(view.availablePersonas).toEqual([
      expect.objectContaining({ profileId: parent.profileId, isActive: true }),
    ]);
  });

  it('lets a parent view as their child, and no one else', async () => {
    const view = await service.sidebarUser(asUser(parent), parent.token, {
      accountId: parent.accountId,
      profileId: child.profileId,
    });
    expect(view.profileVM).toMatchObject({ kind: 'child', ids: { id: child.profileId } });
    await expect(
      service.sidebarUser(asUser(parent), parent.token, {
        accountId: parent.accountId,
        profileId: stranger.profileId,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('never builds someone else’s account', async () => {
    await expect(
      service.sidebarUser(asUser(child), child.token, {
        accountId: parent.accountId,
        profileId: parent.profileId,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
