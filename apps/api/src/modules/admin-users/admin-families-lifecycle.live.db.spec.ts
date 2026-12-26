import { ForbiddenException } from '@nestjs/common';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { AdminFamiliesService } from './admin-families.service';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: async () => null,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * ADR-040 §1: staff rename, archive and restore families. Renaming needs `users.update`
 * and archiving `users.remove`, from the role or from a team that looks after the family
 * (ADR-037). Each change is in the audit log, for the family to see.
 */
describeLive('family life cycle (live)', () => {
  let world: LiveConversations;
  let owner: Person, sam: Person;
  let mum: Person, kid: Person, dad: Person, kid2: Person;
  let ours: string, theirs: string;
  const families = new AdminFamiliesService();

  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const listedIds = async (person: Person, status: 'active' | 'archived') =>
    (await families.list(person.authUserId, person.token, world.orgId, status))
      .map((row) => row.familyId)
      .sort();
  const failure = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (error: unknown) => error,
    );

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [owner, sam, mum, kid, dad, kid2] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child', { name: 'Kid' }),
      world.person('guardian', { name: 'Dad' }),
      world.person('child', { name: 'Other kid' }),
    ]);
    // Sam may do nothing with people from a role: only through the team below.
    const { data: role } = must(
      await world.service
        .from('org_custom_roles')
        .insert({ org_id: world.orgId, name: 'Hosts', permissions: ['sessions.host'] })
        .select('id')
        .single<{ id: string }>(),
    );
    must(
      await world.service.from('org_member_custom_roles').insert({
        org_id: world.orgId,
        account_id: sam.accountId,
        custom_role_id: role!.id,
      }),
    );
    ours = await world.family([mum], [kid]);
    theirs = await world.family([dad], [kid2]);
    const { data: team } = must(
      await world.service
        .from('staff_teams')
        .insert({
          org_id: world.orgId,
          name: 'North pod',
          kind: 'home',
          permissions: ['users.view', 'users.update'],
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
  }, 120_000);

  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('offers each reader only the actions their role or team allows', async () => {
    const forOwner = await families.list(owner.authUserId, owner.token, world.orgId);
    expect(forOwner.map((row) => [row.familyId, row.actions]).sort()).toEqual(
      [
        [ours, { rename: true, archive: true }],
        [theirs, { rename: true, archive: true }],
      ].sort(),
    );
    const forSam = await families.list(sam.authUserId, sam.token, world.orgId);
    expect(forSam.map((row) => [row.familyId, row.actions])).toEqual([
      [ours, { rename: true, archive: false }],
    ]);
  });

  it('renames a family for a team member who may update it, and records it', async () => {
    const renamed = await families.rename(sam.authUserId, world.orgId, ours, {
      displayName: '  The   North family ',
    });
    expect(renamed).toMatchObject({ displayName: 'The North family', changed: true });
    const again = await families.rename(sam.authUserId, world.orgId, ours, {
      displayName: 'The North family',
    });
    expect(again.changed).toBe(false);

    const { data: events } = must(
      await world.service
        .from('audit_events')
        .select('action, actor_account_id, subject_account_ids, details')
        .eq('org_id', world.orgId)
        .eq('target_id', ours)
        .eq('action', 'family.renamed'),
    );
    expect(events).toHaveLength(1);
    expect(events![0]).toMatchObject({
      actor_account_id: sam.accountId,
      details: { after: 'The North family' },
    });
    expect([...(events![0].subject_account_ids as string[])].sort()).toEqual(
      [mum.accountId, kid.accountId].sort(),
    );
  });

  it('refuses a family the team does not look after, and archiving without users.remove', async () => {
    expect(
      await failure(
        families.rename(sam.authUserId, world.orgId, theirs, { displayName: 'Nope' }),
      ),
    ).toBeInstanceOf(ForbiddenException);
    expect(
      await failure(families.archive(sam.authUserId, world.orgId, ours)),
    ).toBeInstanceOf(ForbiddenException);
  });

  it('archives and restores a family, moving it between the two lists', async () => {
    const archived = await families.archive(owner.authUserId, world.orgId, theirs);
    expect(archived.changed).toBe(true);
    expect(archived.archivedAt).toEqual(expect.any(String));
    expect(await listedIds(owner, 'active')).toEqual([ours]);
    expect(await listedIds(owner, 'archived')).toEqual([theirs]);
    expect((await families.archive(owner.authUserId, world.orgId, theirs)).changed).toBe(
      false,
    );

    const restored = await families.restore(owner.authUserId, world.orgId, theirs);
    expect(restored).toMatchObject({ changed: true, archivedAt: null });
    expect(await listedIds(owner, 'active')).toEqual([ours, theirs].sort());
    expect(await listedIds(owner, 'archived')).toEqual([]);

    const { data: events } = must(
      await world.service
        .from('audit_events')
        .select('action')
        .eq('org_id', world.orgId)
        .eq('target_id', theirs)
        .order('occurred_at', { ascending: true }),
    );
    expect(events!.map((event) => event.action)).toEqual([
      'family.archived',
      'family.restored',
    ]);
  });
});
