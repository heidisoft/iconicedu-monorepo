import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { PersonasService } from './personas.service';
import { SignInService } from './sign-in.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * Signing in and choosing a persona (ADR-038 phase 4e) against the local database:
 * sign-in uses the service role as the web route did; personas use the person's
 * session, so row-level security decides as well as the service's own checks.
 */
describeLive('sign-in and personas (live)', () => {
  let world: LiveConversations;
  const signIn = new SignInService();
  const personas = new PersonasService();
  const slug = () => `live-${world.orgId}`;

  async function emailOf(person: Person): Promise<string> {
    const { data } = await world.service
      .from('accounts')
      .select('email')
      .eq('id', person.accountId)
      .single();
    return (data as { email: string }).email;
  }

  /** Leaves the person signed up but with no account of their own in the workspace. */
  async function withoutAccount(person: Person) {
    for (const [table, column, id] of [
      ['profiles', 'account_id', person.accountId],
      ['accounts', 'id', person.accountId],
    ] as const) {
      const { error } = await world.service.from(table).delete().eq(column, id);
      if (error) throw new Error(error.message);
    }
    expect(await world.rows('accounts', { auth_user_id: person.authUserId })).toEqual([]);
  }

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('signs a member in to their workspace with their roles', async () => {
    const owner = await world.person('staff', { role: 'owner', name: 'Sign In Owner' });
    const result = await signIn.signIn(
      { id: owner.authUserId, email: await emailOf(owner) },
      { orgSlug: slug(), intent: 'login' },
    );
    expect(result).toMatchObject({
      status: 'active',
      account: { id: owner.accountId },
      org: { id: world.orgId, slug: slug() },
    });
    expect(result.status === 'active' && result.roles.map((r) => r.role_key)).toEqual([
      'owner',
    ]);
  });

  it('claims the account invited for their email and gives it a starter profile', async () => {
    const invitee = await world.person('guardian', { name: 'Invitee' });
    await world.service.from('profiles').delete().eq('account_id', invitee.accountId);
    await world.service
      .from('accounts')
      .update({ auth_user_id: null, status: 'invited', active_profile_id: null })
      .eq('id', invitee.accountId);

    const result = await signIn.signIn(
      { id: invitee.authUserId, email: await emailOf(invitee) },
      { orgSlug: slug(), intent: 'get-started' },
    );

    expect(result).toMatchObject({
      status: 'active',
      account: { id: invitee.accountId, auth_user_id: invitee.authUserId },
    });
    const profiles = await world.rows('profiles', { account_id: invitee.accountId });
    expect(profiles.map((row) => row.kind)).toEqual(['guardian']);
  });

  it('never takes over an account someone else already claimed', async () => {
    const holder = await world.person('guardian', { name: 'Holder' });
    const newcomer = await world.person('guardian', { name: 'Newcomer' });
    const newcomerEmail = await emailOf(newcomer);
    await withoutAccount(newcomer);
    const moved = await world.service
      .from('accounts')
      .update({ email: newcomerEmail })
      .eq('id', holder.accountId);
    if (moved.error) throw new Error(moved.error.message);

    await signIn
      .signIn(
        { id: newcomer.authUserId, email: newcomerEmail },
        { orgSlug: slug(), intent: 'get-started' },
      )
      .catch(() => undefined);

    const [account] = await world.rows('accounts', { id: holder.accountId });
    expect(account!.auth_user_id).toBe(holder.authUserId);
  });

  it('asks someone with no account to set one up when they only log in', async () => {
    const stranger = await world.person('guardian', { name: 'Stranger' });
    const email = await emailOf(stranger);
    await withoutAccount(stranger);
    await expect(
      signIn.signIn(
        { id: stranger.authUserId, email },
        { orgSlug: slug(), intent: 'login' },
      ),
    ).resolves.toEqual({
      status: 'needs_org_setup',
      org: { id: world.orgId, slug: slug() },
    });
  });

  it('tells the login page whether an email may sign in', async () => {
    const member = await world.person('guardian', { name: 'Eligible' });
    await expect(
      signIn.loginEligibility({ orgSlug: slug(), email: await emailOf(member) }),
    ).resolves.toEqual({ eligible: true });
    await expect(
      signIn.loginEligibility({ orgSlug: slug(), email: 'nobody@example.invalid' }),
    ).resolves.toMatchObject({ eligible: false, reason: 'missing_account' });
  });

  it('adds a persona only with its role, then switches to it', async () => {
    const parent = await world.person('guardian', { name: 'Persona Parent' });
    const user = { id: parent.authUserId };

    await expect(
      personas.add(user, parent.token, parent.accountId, { kind: 'educator' }),
    ).rejects.toMatchObject({ status: 403 });

    await world.service.from('user_roles').insert({
      org_id: world.orgId,
      account_id: parent.accountId,
      role_key: 'educator',
    });
    const added = await personas.add(user, parent.token, parent.accountId, {
      kind: 'educator',
    });
    expect(added.kind).toBe('educator');

    const switched = await personas.switchActive(user, parent.token, parent.accountId, {
      kind: 'educator',
    });
    expect(switched.profileId).toBe(added.profileId);
    const [account] = await world.rows('accounts', { id: parent.accountId });
    expect(account!.active_profile_id).toBe(added.profileId);
  });

  it('refuses switching another person’s account', async () => {
    const owner = await world.person('guardian', { name: 'Owner Of Account' });
    const other = await world.person('guardian', { name: 'Someone Else' });
    await expect(
      personas.switchActive({ id: other.authUserId }, other.token, owner.accountId, {
        profileId: owner.profileId,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
