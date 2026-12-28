import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { requireAddOn } from '@iconicedu/api/lib/org/add-ons';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { OrgRolesService } from '../org-roles/org-roles.service';
import { OrgAddOnsService } from './org-add-ons.service';

jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * ADR-040 §8: an owner switches add-ons on and off. Everyone sees which are on (with
 * their access), an add-on's endpoints answer 404 while it is off, and each change is
 * in the audit log.
 */
describeLive('org add-ons (live)', () => {
  let world: LiveConversations;
  let owner: Person, staff: Person;
  const addOns = new OrgAddOnsService();
  const failure = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (error: unknown) => error,
    );

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start({ addOns: false });
    [owner, staff] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
    ]);
  }, 120_000);

  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('starts with every add-on off for a new organization', async () => {
    const view = await addOns.list(staff.authUserId, world.orgId);
    expect(view.canManage).toBe(false);
    expect(view.addOns.every((addOn) => !addOn.enabled)).toBe(true);
    expect(await failure(requireAddOn(world.orgId, 'tutor_gifts'))).toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lets only an owner switch one, and logs who did', async () => {
    expect(
      await failure(
        addOns.set(staff.authUserId, world.orgId, 'tutor_gifts', { enabled: true }),
      ),
    ).toBeInstanceOf(ForbiddenException);

    const view = await addOns.set(owner.authUserId, world.orgId, 'tutor_gifts', {
      enabled: true,
    });
    expect(view.canManage).toBe(true);
    expect(view.addOns.find((addOn) => addOn.key === 'tutor_gifts')?.enabled).toBe(true);
    await expect(requireAddOn(world.orgId, 'tutor_gifts')).resolves.toBeUndefined();

    const { data: events } = await world.service
      .from('audit_events')
      .select('action, actor_account_id, details')
      .eq('org_id', world.orgId)
      .eq('action', 'org_add_on.changed');
    expect(events).toEqual([
      {
        action: 'org_add_on.changed',
        actor_account_id: owner.accountId,
        details: { addOn: 'tutor_gifts', before: false, after: true },
      },
    ]);
  });

  it("returns what is on with each member's access", async () => {
    const me = await new OrgRolesService().me(staff.authUserId, world.orgId);
    expect(me.addOns).toEqual(['tutor_gifts']);

    await addOns.set(owner.authUserId, world.orgId, 'tutor_gifts', { enabled: false });
    expect(
      (await new OrgRolesService().me(staff.authUserId, world.orgId)).addOns,
    ).toEqual([]);
    expect(await failure(requireAddOn(world.orgId, 'tutor_gifts'))).toBeInstanceOf(
      NotFoundException,
    );
  });
});
