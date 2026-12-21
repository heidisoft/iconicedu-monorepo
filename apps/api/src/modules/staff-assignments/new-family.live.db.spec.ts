import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ProfilesService } from '@iconicedu/api/modules/profiles/profiles.service';
import { StaffHomeService } from '@iconicedu/api/modules/staff-home/staff-home.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { DefaultFamilyLeadService } from './default-family-lead.service';

jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/posthog-openfeature'),
  evaluateApiBooleanFlag: async () => true,
}));
type Published = { eventType: string; scope: { userId?: string } };
const mockPublished: Published[] = [];
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async (event: Published) => {
    mockPublished.push(event);
    return null;
  },
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-029 §9: what happens to a family from the moment a parent adds their first child. */
describeLive('a new family (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let owner: Person, staff: Person;
  let defaults: DefaultFamilyLeadService;
  const profiles = new ProfilesService({ seedDefaults: async () => {} } as never);
  const addChild = (parent: Person, firstName: string) =>
    profiles.createChildProfile(parent.token, {
      orgId: world.orgId,
      displayName: firstName,
      firstName,
      lastName: 'Rivera',
      birthYear: 2015,
      gradeLevel: 'grade-5',
    });
  const assignments = () => world.rows('staff_assignments', { org_id: world.orgId });
  const needLead = async () =>
    (
      await new StaffHomeService(prisma as never, {} as never, {} as never).get(
        owner.authUserId,
        world.orgId,
      )
    ).attention.find(({ kind }) => kind === 'families_need_lead')?.count ?? 0;

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    defaults = new DefaultFamilyLeadService(prisma as never);
    [owner, staff] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Lee' }),
    ]);
    const { error } = await world.service.from('org_member_policies').upsert({
      org_id: world.orgId,
      policies: { messaging: { familyContact: 'support' } },
    });
    if (error) throw new Error(error.message);
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('needs a lead until one is chosen for new families', async () => {
    const first = await world.person('guardian');
    await addChild(first, 'Kit');
    expect(await assignments()).toEqual([]);
    expect(await needLead()).toBe(1);

    expect(await defaults.get(owner.authUserId, world.orgId)).toEqual({
      lead: null,
      canAssign: true,
    });
    const saved = await defaults.set(owner.authUserId, {
      orgId: world.orgId,
      profileId: staff.profileId,
    });
    expect(saved.lead).toMatchObject({ displayName: 'Lee', active: true });

    mockPublished.length = 0;
    const second = await world.person('guardian');
    await addChild(second, 'Ana');
    expect(await assignments()).toMatchObject([
      { staff_profile_id: staff.profileId, role: 'lead', ended_at: null },
    ]);
    expect(mockPublished.map((event) => [event.eventType, event.scope.userId])).toEqual([
      ['staff.assignment.added', staff.profileId],
      ['staff.contact.changed', second.profileId],
    ]);
    // Another child is not another family, and the earlier family still waits for someone.
    await addChild(second, 'Ben');
    await addChild(first, 'Sol');
    expect(await assignments()).toHaveLength(1);
    expect(await needLead()).toBe(1);
  }, 60_000);

  it('can be set only by people who assign staff', async () => {
    await expect(
      defaults.set(staff.authUserId, { orgId: world.orgId, profileId: null }),
    ).rejects.toThrow('permission');
    await expect(defaults.set(owner.authUserId, { orgId: world.orgId })).rejects.toThrow(
      'profileId must be an id',
    );
  });
});
