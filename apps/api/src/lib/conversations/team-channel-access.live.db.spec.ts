import { randomUUID } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { resolveConversationAccess } from './conversation-access';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: async () => true,
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-037 step 2: in a classroom's channel, a team's message and session permissions hold. */
describeLive('team permissions in classroom channels (live)', () => {
  let world: LiveConversations;
  let sam: Person, rae: Person, tutor: Person, mum: Person, child: Person;
  let ours: { spaceId: string; channelId: string };
  let theirs: { spaceId: string; channelId: string };
  let other: string;

  const must = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  const access = (person: Person, channelId: string) =>
    resolveConversationAccess({
      supabase: world.service,
      orgId: world.orgId,
      channelId,
      authUserId: person.authUserId,
      profileId: person.profileId,
    });
  const observes = async (person: Person, channelId: string) => {
    const client = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_ANON_KEY!,
      {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${person.token}` } },
      },
    );
    const { data, error } = await client.rpc('can_staff_observe_channel', {
      _channel_id: channelId,
    });
    if (error) throw new Error(error.message);
    return data as boolean;
  };
  const meeting = async (channelId: string) => {
    const id = randomUUID();
    must(
      await world.service.from('channel_live_sessions').insert({
        id,
        org_id: world.orgId,
        channel_id: channelId,
        provider: 'zoom',
        session_scope_key: `scope-${id}`,
        status: 'live',
        started_by_profile_id: tutor.profileId,
        join_path: `/join/${id}`,
      }),
    );
    return id;
  };
  const hosts = async (person: Person, session: string) => {
    const { data, error } = await world.service.rpc('live_session_can_host', {
      p_session: session,
      p_user: person.authUserId,
    });
    if (error) throw new Error(error.message);
    return data as boolean;
  };

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [sam, rae, tutor, mum, child] = await Promise.all([
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('staff', { role: 'staff', name: 'Rae' }),
      world.person('educator', { name: 'Tia' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('child'),
    ]);
    // Neither role holds anything about messages or sessions.
    const { data: role } = must(
      await world.service
        .from('org_custom_roles')
        .insert({ org_id: world.orgId, name: 'People only', permissions: ['users.view'] })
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
    ours = await world.classroom([mum, child, tutor]);
    theirs = await world.classroom([mum, child, tutor]);
    other = await world.channel([mum, tutor], { kind: 'channel', purpose: 'general' });
    const { data: team } = must(
      await world.service
        .from('staff_teams')
        .insert({
          org_id: world.orgId,
          name: 'North pod',
          kind: 'classroom_support',
          permissions: [
            'messages.view',
            'messages.post',
            'messages.moderate',
            'sessions.host',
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
      await world.service.from('staff_team_classrooms').insert({
        org_id: world.orgId,
        team_id: team!.id,
        learning_space_id: ours.spaceId,
      }),
    );
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('reads, posts and moderates in the team’s classroom channel without joining', async () => {
    expect(await access(sam, ours.channelId)).toMatchObject({
      mode: 'observer',
      isMember: false,
      canRead: true,
      canPost: true,
      canModerate: true,
    });
  });

  it('holds nothing in another classroom’s channel, or in a channel of no classroom', async () => {
    for (const channelId of [theirs.channelId, other])
      expect(await access(sam, channelId)).toMatchObject({
        mode: 'none',
        canRead: false,
        canPost: false,
        canModerate: false,
      });
    expect(await access(rae, ours.channelId)).toMatchObject({ mode: 'none' });
  });

  it('opens the channel to row-level security, and so to Realtime, the same way', async () => {
    expect(await observes(sam, ours.channelId)).toBe(true);
    expect(await observes(sam, theirs.channelId)).toBe(false);
    expect(await observes(rae, ours.channelId)).toBe(false);
  });

  it('hosts the team’s classroom meetings only', async () => {
    expect(await hosts(sam, await meeting(ours.channelId))).toBe(true);
    expect(await hosts(sam, await meeting(theirs.channelId))).toBe(false);
    expect(await hosts(rae, await meeting(ours.channelId))).toBe(false);
  });
});
