import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { MyAccountsService } from './my-accounts.service';
import { OrgDirectoryService } from '../org-directory/org-directory.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * The person's accounts and family view (ADR-038 phase 4d) against the local
 * database: row-level security decides what their session may read.
 */
describeLive('my accounts and family view (live)', () => {
  let world: LiveConversations;
  let parent: Person;
  let child: Person;
  const service = new MyAccountsService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    parent = await world.person('guardian', { name: 'Mine Parent' });
    child = await world.person('child', { name: 'Mine Child' });
    await world.family([parent], [child]);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('lists the parent’s account with its workspace', async () => {
    const mine = await service.mine({ id: parent.authUserId }, parent.token);
    expect(mine.map((item) => item.account.id)).toEqual([parent.accountId]);
    expect(mine[0]!.org?.id).toBe(world.orgId);
  });

  it('finds the parent’s own profile and their linked child', async () => {
    const view = await service.familyView(
      { id: parent.authUserId },
      parent.token,
      parent.accountId,
    );
    expect(view.guardianProfile?.id).toBe(parent.profileId);
    expect(view.linkedChildProfiles.map((row) => row.id)).toEqual([child.profileId]);
  });

  it('refuses a child’s session reading the parent’s family view', async () => {
    await expect(
      service.familyView({ id: child.authUserId }, child.token, parent.accountId),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('names the workspace in the public directory', async () => {
    const entry = await new OrgDirectoryService().byId(world.orgId);
    expect(entry?.id).toBe(world.orgId);
  });
});
