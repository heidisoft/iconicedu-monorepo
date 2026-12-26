import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import {
  assertMayAddParticipants,
  assessmentDeliveryChannels,
  requireAssessmentDeliveryCreator,
  requireAssessmentDeliveryManager,
  requireAssessmentLibraryReader,
  requireAssessmentOrgManager,
  requireAssessmentSessionAccess,
  requireAssessmentSessionManager,
} from './assessment-access';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * ADR-037 step 4: a team that gives assessments works the deliveries sent to its
 * classrooms' channels and its families' learners' sessions; the test library and the
 * organization's deliveries stay with the role, and the database no longer opens either.
 */
describeLive('assessments by team permission (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let owner: Person, sam: Person, rae: Person, kid: Person, mum: Person, other: Person;
  let ours: { spaceId: string; channelId: string };
  let theirs: { spaceId: string; channelId: string };
  let testId: string, oursDelivery: string, theirsDelivery: string;
  let kidSession: string, otherSession: string;

  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const failure = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (error: unknown) => error,
    );
  const insert = async (table: string, row: Record<string, unknown>) => {
    const { data } = must(
      await world.service.from(table).insert(row).select('id').single<{ id: string }>(),
    );
    return data!.id;
  };

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    [owner, sam, rae, kid, mum, other] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('child', { name: 'Kid' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child', { name: 'Other kid' }),
    ]);
    // Sam and Rae have no assessments from their role: only Sam's team gives them.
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
    ours = await world.classroom([kid]);
    theirs = await world.classroom([other]);
    const team = await insert('staff_teams', {
      org_id: world.orgId,
      name: 'Maths support',
      kind: 'classroom_support',
      permissions: ['assessments.view', 'assessments.assign', 'assessments.grade'],
    });
    must(
      await world.service.from('staff_team_members').insert({
        org_id: world.orgId,
        team_id: team,
        staff_profile_id: sam.profileId,
      }),
    );
    must(
      await world.service.from('staff_team_classrooms').insert({
        org_id: world.orgId,
        team_id: team,
        learning_space_id: ours.spaceId,
      }),
    );
    testId = await insert('assessment_tests', {
      org_id: world.orgId,
      title: 'Fractions',
    });
    oursDelivery = await insert('assessment_deliveries', {
      org_id: world.orgId,
      test_id: testId,
      title: 'Ours',
      access_type: 'class',
      channel_id: ours.channelId,
    });
    theirsDelivery = await insert('assessment_deliveries', {
      org_id: world.orgId,
      test_id: testId,
      title: 'Theirs',
      access_type: 'class',
      channel_id: theirs.channelId,
    });
    kidSession = await insert('assessment_sessions', {
      delivery_id: oursDelivery,
      profile_id: kid.profileId,
    });
    otherSession = await insert('assessment_sessions', {
      delivery_id: theirsDelivery,
      profile_id: other.profileId,
    });
  }, 60_000);
  afterAll(async () => {
    if (world?.orgId) {
      await prisma.$executeRaw`
        delete from public.assessment_sessions where delivery_id in (
          select id from public.assessment_deliveries where org_id = ${world.orgId}::uuid)`;
      await prisma.$executeRaw`
        delete from public.assessment_deliveries where org_id = ${world.orgId}::uuid`;
      await prisma.$executeRaw`
        delete from public.assessment_tests where org_id = ${world.orgId}::uuid`;
    }
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('lists every delivery for the role, and only its classrooms’ for a team', async () => {
    await expect(assessmentDeliveryChannels(owner.authUserId, world.orgId)).resolves.toBe(
      null,
    );
    await expect(
      assessmentDeliveryChannels(sam.authUserId, world.orgId),
    ).resolves.toEqual([ours.channelId]);
    expect(
      await failure(assessmentDeliveryChannels(rae.authUserId, world.orgId)),
    ).toBeInstanceOf(ForbiddenException);
  });

  it('opens, changes and sends only the deliveries of the team’s classrooms', async () => {
    await expect(
      requireAssessmentDeliveryManager(
        sam.authUserId,
        oursDelivery,
        'assessments.view',
        world.orgId,
      ),
    ).resolves.toMatchObject({ throughTeam: true, channelId: ours.channelId });
    expect(
      await failure(
        requireAssessmentDeliveryManager(
          sam.authUserId,
          theirsDelivery,
          'assessments.view',
        ),
      ),
    ).toBeInstanceOf(ForbiddenException);
    expect(
      await failure(
        requireAssessmentDeliveryManager(
          sam.authUserId,
          oursDelivery,
          'assessments.view',
          'x',
        ),
      ),
    ).toBeInstanceOf(NotFoundException);
    await expect(
      requireAssessmentDeliveryCreator(sam.authUserId, world.orgId, ours.channelId),
    ).resolves.toBeTruthy();
    for (const channel of [theirs.channelId, null])
      expect(
        await failure(
          requireAssessmentDeliveryCreator(sam.authUserId, world.orgId, channel),
        ),
      ).toBeInstanceOf(ForbiddenException);
    // The organization-wide checks never count the team.
    expect(
      await failure(
        requireAssessmentOrgManager(sam.authUserId, world.orgId, 'assessments.view'),
      ),
    ).toBeInstanceOf(ForbiddenException);
  });

  it('adds only the classroom’s people when the team sends it', async () => {
    const actor = await requireAssessmentDeliveryManager(
      sam.authUserId,
      oursDelivery,
      'assessments.assign',
    );
    await expect(
      assertMayAddParticipants(sam.authUserId, actor, [kid.profileId]),
    ).resolves.toBeUndefined();
    expect(
      await failure(assertMayAddParticipants(sam.authUserId, actor, [other.profileId])),
    ).toBeInstanceOf(ForbiddenException);
  });

  it('opens and grades only the sessions of the team’s classrooms', async () => {
    await expect(
      requireAssessmentSessionAccess(sam.authUserId, kidSession),
    ).resolves.toMatchObject({ anonymous: false });
    expect(
      await failure(requireAssessmentSessionAccess(sam.authUserId, otherSession)),
    ).toBeInstanceOf(ForbiddenException);
    await expect(
      requireAssessmentSessionManager(sam.authUserId, kidSession, 'assessments.grade'),
    ).resolves.toMatchObject({ throughTeam: true });
    expect(
      await failure(
        requireAssessmentSessionManager(
          sam.authUserId,
          otherSession,
          'assessments.grade',
        ),
      ),
    ).toBeInstanceOf(ForbiddenException);
    // A guardian who isn't the learner's still can't.
    expect(
      await failure(requireAssessmentSessionAccess(mum.authUserId, kidSession)),
    ).toBeInstanceOf(ForbiddenException);
  });

  it('lets a team that sends assessments read the test library to choose one', async () => {
    await expect(
      requireAssessmentLibraryReader(sam.authUserId, world.orgId),
    ).resolves.toMatchObject({ throughTeam: true });
    expect(
      await failure(requireAssessmentLibraryReader(rae.authUserId, world.orgId)),
    ).toBeInstanceOf(ForbiddenException);
  });

  it('keeps tests and deliveries out of direct reads and writes', async () => {
    const as = (person: Person) =>
      createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${person.token}` } },
      });
    for (const person of [owner, kid]) {
      for (const table of [
        'assessment_tests',
        'assessment_deliveries',
        'assessment_items',
      ]) {
        const { data, error } = await as(person).from(table).select('id');
        expect(error ?? data).toBeTruthy();
        expect(data ?? []).toEqual([]);
      }
      const { error } = await as(person)
        .from('assessment_tests')
        .insert({ org_id: world.orgId, title: 'Direct' });
      expect(error).toBeTruthy();
    }
  });
});
