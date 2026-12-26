import { ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { BillingPricingService } from './billing-pricing.service';
import { BillingStaffAreaService } from './billing-staff-area.service';
import { CreditRefundsService } from './credit-refunds.service';
import { FamilyBillingService } from './family-billing.service';
import { TutorEarningsService } from './tutor-earnings.service';
import { TutorInvitesService } from '@iconicedu/api/modules/booking/tutor-invites.service';
import { TutorOptionsService } from '@iconicedu/api/modules/tutor-options/tutor-options.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * ADR-037 step 3c: a team that gives billing works the billing of its own families and
 * sees its own tutors' rates; organization-wide billing stays with the role.
 */
describeLive('billing by team permission (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let owner: Person, sam: Person, rae: Person, tia: Person, tom: Person;
  let mum: Person, kid: Person, dad: Person, kid2: Person;
  let ours: string, theirs: string;
  let area: BillingStaffAreaService;
  let family: FamilyBillingService;
  let refunds: CreditRefundsService;
  let pricing: BillingPricingService;
  let earnings: TutorEarningsService;

  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const refused = async (work: Promise<unknown>) =>
    expect(
      await work.then(
        () => null,
        (error: unknown) => error,
      ),
    ).toBeInstanceOf(ForbiddenException);
  const searched = async (who: Person) =>
    (await area.searchFamilies(who.authUserId, world.orgId, {})).families
      .map((row) => row.familyId)
      .sort();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    const db = prisma as unknown as PrismaService;
    family = new FamilyBillingService(db, {} as never, {} as never, {} as never);
    area = new BillingStaffAreaService(db, {} as never, family);
    refunds = new CreditRefundsService(db, {} as never, {} as never);
    pricing = new BillingPricingService(db);
    earnings = new TutorEarningsService(db);
    [owner, sam, rae, tia, tom, mum, kid, dad, kid2] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('educator', { name: 'Tia' }),
      world.person('educator', { name: 'Tom' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child', { name: 'Kid' }),
      world.person('guardian', { name: 'Dad' }),
      world.person('child', { name: 'Other kid' }),
    ]);
    // Sam and Rae have no billing from their role: only Sam's team gives it.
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
    for (const tutor of [tia, tom])
      must(
        await world.service
          .from('educator_profiles')
          .upsert(
            { org_id: world.orgId, profile_id: tutor.profileId },
            { onConflict: 'profile_id', ignoreDuplicates: true },
          ),
      );
    ours = await world.family([mum], [kid]);
    theirs = await world.family([dad], [kid2]);
    for (const familyId of [ours, theirs])
      must(
        await world.service
          .from('family_billing_accounts')
          .insert({ org_id: world.orgId, family_id: familyId, currency: 'USD' }),
      );
    const { data: team } = must(
      await world.service
        .from('staff_teams')
        .insert({
          org_id: world.orgId,
          name: 'Billing desk',
          kind: 'billing',
          permissions: [
            'users.view',
            'billing.view',
            'billing.operate',
            'billing.refund',
          ],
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
    // The billing accounts made here; the world removes the rest.
    if (world?.orgId)
      await prisma.$executeRaw`
        delete from public.family_billing_accounts where org_id = ${world.orgId}::uuid`;
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('finds every family for the role, and only the team’s for a member', async () => {
    expect(await searched(owner)).toEqual([ours, theirs].sort());
    expect(await searched(sam)).toEqual([ours]);
    await refused(searched(rae));
  });

  it('opens a family’s billing only where the team looks after it', async () => {
    await expect(
      area.familyDetail(sam.authUserId, world.orgId, ours),
    ).resolves.toBeTruthy();
    await expect(
      family.summaryForStaff(sam.authUserId, world.orgId, ours),
    ).resolves.toBeTruthy();
    await refused(area.familyDetail(sam.authUserId, world.orgId, theirs));
    await refused(family.summaryForStaff(sam.authUserId, world.orgId, theirs));
    await refused(area.familyDetail(rae.authUserId, world.orgId, ours));
  });

  it('lists refunds for the team’s families, and keeps organization-wide billing to the role', async () => {
    await expect(refunds.list(sam.authUserId, world.orgId)).resolves.toEqual({
      refunds: [],
    });
    await refused(refunds.list(rae.authUserId, world.orgId));
    await refused(area.overview(sam.authUserId, world.orgId));
    await refused(area.exceptionQueue(sam.authUserId, world.orgId));
  });

  it('shows a tutor’s rates only to the team that looks after the tutor', async () => {
    const asOf = new Date().toISOString().slice(0, 10);
    await expect(
      pricing.listTutorRates(sam.authUserId, world.orgId, tia.profileId, 'USD', asOf),
    ).resolves.toBeTruthy();
    await refused(
      pricing.listTutorRates(sam.authUserId, world.orgId, tom.profileId, 'USD', asOf),
    );
  });

  it('sends family prices only to staff who set prices, never through a team (ADR-040 §3)', async () => {
    const asOf = new Date().toISOString().slice(0, 10);
    const forOwner = await pricing.listTutorRates(
      owner.authUserId,
      world.orgId,
      tia.profileId,
      'USD',
      asOf,
    );
    expect(forOwner.familyPricing).toBeDefined();

    // Sam reads Tia's rates through the team's billing.view: no family price.
    const forTeam = await pricing.listTutorRates(
      sam.authUserId,
      world.orgId,
      tia.profileId,
      'USD',
      asOf,
    );
    expect(forTeam.familyPricing).toBeUndefined();
    expect(forTeam.subjects.every((subject) => !subject.familyPricing)).toBe(true);
    expect(forTeam.classrooms.every((classroom) => !classroom.familyPrice)).toBe(true);

    // A tutor given the staff role and a role that sets prices has no staff profile,
    // so gets none either.
    const { data: pricer } = must(
      await world.service
        .from('org_custom_roles')
        .insert({
          org_id: world.orgId,
          name: 'Tutor pricer',
          permissions: ['billing.view', 'billing.settings'],
        })
        .select('id')
        .single<{ id: string }>(),
    );
    must(
      await world.service
        .from('user_roles')
        .insert({ org_id: world.orgId, account_id: tom.accountId, role_key: 'staff' }),
    );
    must(
      await world.service.from('org_member_custom_roles').insert({
        org_id: world.orgId,
        account_id: tom.accountId,
        custom_role_id: pricer!.id,
      }),
    );
    // He holds billing.settings: only the missing staff profile keeps the prices away.
    expect((await loadOrgAccess(tom.authUserId, world.orgId)).permissions).toContain(
      'billing.settings',
    );
    expect(await pricing.seesFamilyPrices(tom.authUserId, world.orgId)).toBe(false);
    const forTutor = await pricing.listTutorRates(
      tom.authUserId,
      world.orgId,
      tia.profileId,
      'USD',
      asOf,
    );
    expect(forTutor.familyPricing).toBeUndefined();
  });

  it('shows a tutor’s earnings to the team that looks after them, without family prices', async () => {
    const forTeam = await earnings.tutorEarnings(
      sam.authUserId,
      world.orgId,
      tia.profileId,
    );
    expect(forTeam).toMatchObject({
      tutorProfileId: tia.profileId,
      showsFamilyPrice: false,
    });
    expect(
      forTeam.periods.flatMap((period) =>
        [...period.payable, ...period.waitingForFamilyPayment, ...period.other].map(
          (lesson) => lesson.familyPriceMinor,
        ),
      ),
    ).toEqual(expect.not.arrayContaining([expect.any(Number)]));
    await refused(earnings.tutorEarnings(sam.authUserId, world.orgId, tom.profileId));
    await refused(earnings.tutorEarnings(rae.authUserId, world.orgId, tia.profileId));
    // The role sees family prices, for every tutor.
    await expect(
      earnings.tutorEarnings(owner.authUserId, world.orgId, tom.profileId),
    ).resolves.toMatchObject({ tutorProfileId: tom.profileId, showsFamilyPrice: true });
    // The organization-wide report stays with the role.
    await refused(
      earnings.report(sam.authUserId, world.orgId, new Date().toISOString().slice(0, 7)),
    );
  });

  it('opens a tutor’s options and invite link to the team that looks after them', async () => {
    const db = prisma as unknown as PrismaService;
    const options = new TutorOptionsService(db, {} as never);
    const invites = new TutorInvitesService(db, {} as never);

    const tutorOptions = await options.getTutor(
      sam.authUserId,
      world.orgId,
      tia.profileId,
    );
    expect(tutorOptions).toMatchObject({ tutorProfileId: tia.profileId, canEdit: false });
    await expect(
      invites.forStaff(sam.authUserId, world.orgId, tia.profileId),
    ).resolves.toMatchObject({ canRevoke: false });

    // Not a tutor the team looks after, nor the academy's defaults; nor for Rae.
    await refused(options.getTutor(sam.authUserId, world.orgId, tom.profileId));
    await refused(invites.forStaff(sam.authUserId, world.orgId, tom.profileId));
    await refused(options.getOrg(sam.authUserId, world.orgId));
    await refused(options.getTutor(rae.authUserId, world.orgId, tia.profileId));
  });
});
