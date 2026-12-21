import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ChannelCreatePayload } from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  createFakeSupabase,
  type FakeTables,
} from '@iconicedu/api/modules/org-roles/org-roles.fake-supabase';
import { assertCommunityEnabled } from '@iconicedu/api/lib/community/community-posts';
import { AdminChannelWriteService } from './admin-channel-write.service';
import { parseChannelPayload } from './admin-channels.dto';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/community/community-posts', () => ({
  assertCommunityEnabled: jest.fn(async () => undefined),
}));

const ORG = 'org-1';

function setup(role: string | null = 'staff', channel: Record<string, unknown> = {}) {
  const tables: FakeTables = {
    orgs: [{ id: ORG, primary_owner_account_id: 'someone' }],
    accounts: [
      {
        id: 'acct-1',
        org_id: ORG,
        auth_user_id: 'auth-1',
        status: 'active',
        deleted_at: null,
      },
    ],
    user_roles: role
      ? [{ org_id: ORG, account_id: 'acct-1', role_key: role, deleted_at: null }]
      : [],
    profiles: ['me', 'mum', 'tutor'].map((id) => ({
      id,
      org_id: ORG,
      account_id: id === 'me' ? 'acct-1' : `${id}-acct`,
      deleted_at: null,
    })),
    channels: [
      {
        id: 'chan-1',
        org_id: ORG,
        kind: 'channel',
        topic: 'General',
        description: null,
        icon_key: null,
        visibility: 'private',
        purpose: 'general',
        status: 'active',
        posting_policy_kind: 'members-only',
        allow_threads: true,
        allow_reactions: true,
        deleted_at: null,
        ...channel,
      },
    ],
    channel_members: [
      {
        org_id: ORG,
        channel_id: 'chan-1',
        profile_id: 'tutor',
        role_in_channel: 'manager',
        joined_at: 'long ago',
        deleted_at: null,
      },
      {
        org_id: ORG,
        channel_id: 'chan-1',
        profile_id: 'mum',
        role_in_channel: null,
        joined_at: 'long ago',
        deleted_at: null,
      },
    ],
    channel_capabilities: [],
    org_audit_events: [],
  };
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(createFakeSupabase(tables));
  return tables;
}

function payload(
  basics: Partial<ChannelCreatePayload['basics']> = {},
  participants = ['tutor', 'mum'],
): ChannelCreatePayload {
  return {
    basics: {
      topic: 'General',
      kind: 'channel',
      purpose: 'general',
      visibility: 'private',
      description: null,
      iconKey: null,
      ...basics,
    },
    postingPolicy: { kind: 'members-only', allowThreads: true, allowReactions: true },
    participants: participants.map((profileId) => ({ profileId, roleInChannel: null })),
    capabilities: [],
  } as ChannelCreatePayload;
}

const members = (tables: FakeTables, channelId = 'chan-1') =>
  tables
    .channel_members!.filter(
      (row) => row.channel_id === channelId && row.deleted_at == null,
    )
    .map((row) => row.profile_id);

describe('AdminChannelWriteService', () => {
  const service = new AdminChannelWriteService();

  it('creates a channel with its members and records it', async () => {
    const tables = setup();
    const { channelId } = await service.create(
      'auth-1',
      ORG,
      payload({ topic: 'Lounge' }, ['mum']),
    );
    expect(tables.channels!.at(-1)).toMatchObject({
      id: channelId,
      topic: 'Lounge',
      join_mode: 'invite',
      audience_kinds: null,
      created_by_profile_id: 'me',
    });
    expect(members(tables, channelId)).toEqual(['mum']);
    expect(tables.org_audit_events).toEqual([
      expect.objectContaining({ action: 'channel.created', target_id: channelId }),
    ]);
  });

  describe('membership', () => {
    const announcement = (membership?: ChannelCreatePayload['membership']) => ({
      ...payload({ topic: 'News', purpose: 'announcements' }, ['mum']),
      postingPolicy: {
        kind: 'staff-only' as const,
        allowThreads: false,
        allowReactions: false,
      },
      membership,
    });

    it('sends announcements to families, tutors and staff unless chosen otherwise', async () => {
      const tables = setup();
      const { channelId } = await service.create('auth-1', ORG, announcement());
      expect(tables.channels!.at(-1)).toMatchObject({
        join_mode: 'automatic',
        audience_kinds: ['guardian', 'educator', 'staff'],
      });
      // The database fills it from the audience; the list only marks managers.
      expect(members(tables, channelId)).toEqual([]);
      expect(tables.org_audit_events!.at(-1)).toMatchObject({
        details: expect.objectContaining({ joinMode: 'automatic' }),
      });
    });

    it('refuses a membership the type does not offer', async () => {
      const tables = setup();
      await expect(
        service.create(
          'auth-1',
          ORG,
          announcement({ joinMode: 'open', audienceKinds: null }),
        ),
      ).rejects.toThrow('Announcements can’t be “Open to join”');
      await expect(
        service.create('auth-1', ORG, {
          ...payload(),
          membership: { joinMode: 'open', audienceKinds: ['guardian'] },
        }),
      ).rejects.toThrow('Only a channel that is open to join is listed');
      await expect(
        service.create('auth-1', ORG, {
          ...payload({ visibility: 'public' }),
          membership: { joinMode: 'open', audienceKinds: [] },
        }),
      ).rejects.toThrow('Choose who the channel is for');
      expect(tables.channels).toHaveLength(1);
    });

    it('opens a channel to an audience and records the change', async () => {
      const tables = setup();
      await service.update('auth-1', ORG, 'chan-1', {
        ...payload({ visibility: 'public' }),
        membership: { joinMode: 'open', audienceKinds: ['guardian', 'staff'] },
      });
      expect(tables.channels![0]).toMatchObject({
        join_mode: 'open',
        audience_kinds: ['guardian', 'staff'],
      });
      expect(tables.org_audit_events!.at(-1)).toMatchObject({
        details: expect.objectContaining({
          changed: expect.arrayContaining(['membership']),
          joinMode: ['invite', 'open'],
        }),
      });
    });

    it('keeps a channel’s membership when the form sends none', async () => {
      const tables = setup('staff', {
        join_mode: 'open',
        audience_kinds: ['guardian'],
        visibility: 'public',
      });
      await service.update(
        'auth-1',
        ORG,
        'chan-1',
        payload({ topic: 'Renamed', visibility: 'public' }),
      );
      expect(tables.channels![0]).toMatchObject({
        join_mode: 'open',
        audience_kinds: ['guardian'],
      });
    });

    it('leaves the members of an automatic channel to its audience', async () => {
      const tables = setup('staff', {
        purpose: 'announcements',
        posting_policy_kind: 'staff-only',
        allow_threads: false,
        allow_reactions: false,
        join_mode: 'automatic',
        audience_kinds: ['guardian', 'educator'],
      });
      await service.update('auth-1', ORG, 'chan-1', {
        ...announcement(),
        participants: [{ profileId: 'mum', roleInChannel: 'manager' }],
      });
      // The tutor is not dropped for being left off the list; mum is marked a manager.
      expect(members(tables)).toEqual(['tutor', 'mum']);
      expect(
        tables.channel_members!.find((row) => row.profile_id === 'mum')?.role_in_channel,
      ).toBe('manager');
    });
  });

  describe('a community', () => {
    const community = (
      settings = { slowModeSeconds: 60, approvalPosts: 3 },
      audienceKinds: string[] = ['guardian', 'educator'],
    ) =>
      ({
        ...payload(
          { topic: 'Grade 6 maths', purpose: 'community', visibility: 'public' },
          ['mum'],
        ),
        membership: { joinMode: 'open', audienceKinds },
        community: settings,
      }) as ChannelCreatePayload;

    it('is created with its settings and nobody in it', async () => {
      const tables = setup();
      const { channelId } = await service.create('auth-1', ORG, community());
      expect(tables.channels!.at(-1)).toMatchObject({
        purpose: 'community',
        join_mode: 'open',
        slow_mode_seconds: 60,
        approval_posts: 3,
      });
      expect(members(tables, channelId)).toEqual([]);
    });

    it('is never opened to students, and needs the feature on', async () => {
      const tables = setup();
      await expect(
        service.create('auth-1', ORG, community(undefined, ['guardian', 'child'])),
      ).rejects.toBeInstanceOf(BadRequestException);
      (assertCommunityEnabled as jest.Mock).mockRejectedValueOnce(
        new ForbiddenException(),
      );
      await expect(service.create('auth-1', ORG, community())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(tables.channels).toHaveLength(1);
    });

    it('keeps its members and records when fewer posts are checked', async () => {
      const tables = setup('staff', {
        topic: 'Grade 6 maths',
        purpose: 'community',
        visibility: 'public',
        join_mode: 'open',
        audience_kinds: ['guardian', 'educator'],
        slow_mode_seconds: 60,
        approval_posts: 3,
      });
      await service.update(
        'auth-1',
        ORG,
        'chan-1',
        community({ slowModeSeconds: 60, approvalPosts: 0 }),
      );
      expect(tables.channels![0]).toMatchObject({ approval_posts: 0 });
      expect(members(tables)).toEqual(['tutor', 'mum']);
      expect(tables.org_audit_events!.at(-1)).toMatchObject({
        details: expect.objectContaining({
          changed: ['approval'],
          approvalPosts: [3, 0],
        }),
      });
    });
  });

  it('refuses a direct message and people from another organization', async () => {
    const tables = setup();
    await expect(
      service.create('auth-1', ORG, payload({ kind: 'dm' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create('auth-1', ORG, payload({}, ['stranger'])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tables.channels).toHaveLength(1);
  });

  it('refuses tutors, who used to count as managers, and suspended staff', async () => {
    let tables = setup(null);
    const attempts = () => [
      service.create('auth-1', ORG, payload()),
      service.update('auth-1', ORG, 'chan-1', payload({ topic: 'Mine' })),
      service.setStatus('auth-1', ORG, 'chan-1', 'archived'),
      service.remove('auth-1', ORG, 'chan-1'),
    ];
    for (const attempt of attempts())
      await expect(attempt).rejects.toBeInstanceOf(ForbiddenException);
    expect(tables.channels![0]).toMatchObject({ topic: 'General', status: 'active' });

    tables = setup('staff');
    tables.accounts![0]!.status = 'suspended';
    for (const attempt of attempts())
      await expect(attempt).rejects.toBeInstanceOf(ForbiddenException);
    expect(tables.channels![0]).toMatchObject({ topic: 'General', status: 'active' });
  });

  it('changes members by difference, keeping join dates and managers', async () => {
    const tables = setup();
    await service.update('auth-1', ORG, 'chan-1', payload({}, ['tutor', 'me']));
    expect(members(tables)).toEqual(['tutor', 'me']);
    expect(tables.channel_members![0]).toMatchObject({
      joined_at: 'long ago',
      role_in_channel: 'manager',
    });
    expect(tables.org_audit_events).toEqual([
      expect.objectContaining({
        action: 'channel.updated',
        details: expect.objectContaining({
          changed: ['members'],
          addedProfileIds: ['me'],
          removedProfileIds: ['mum'],
        }),
      }),
    ]);

    // Someone added back is a member again, not a second row.
    await service.update('auth-1', ORG, 'chan-1', payload({}, ['tutor', 'mum']));
    expect(members(tables)).toEqual(['tutor', 'mum']);
  });

  it('marks a member as a manager and back', async () => {
    const tables = setup();
    const change = payload();
    change.participants[1]!.roleInChannel = 'manager';
    await service.update('auth-1', ORG, 'chan-1', change);
    expect(tables.channel_members![1]!.role_in_channel).toBe('manager');
    change.participants[1]!.roleInChannel = 'member';
    await service.update('auth-1', ORG, 'chan-1', change);
    expect(tables.channel_members![1]!.role_in_channel).toBeNull();
  });

  it('records nothing when nothing changed', async () => {
    const tables = setup();
    await service.update('auth-1', ORG, 'chan-1', payload());
    expect(tables.org_audit_events).toEqual([]);
  });

  it('leaves a direct message to the people in it, except for archiving', async () => {
    const tables = setup('staff', { kind: 'dm' });
    await expect(
      service.update('auth-1', ORG, 'chan-1', payload({ kind: 'dm' }, ['tutor', 'me'])),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('auth-1', ORG, 'chan-1', payload({ kind: 'channel' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(members(tables)).toEqual(['tutor', 'mum']);

    await service.setStatus('auth-1', ORG, 'chan-1', 'archived');
    expect(tables.channels![0]).toMatchObject({ status: 'archived' });
    expect(tables.channels![0]!.archived_at).toBeTruthy();
    await service.setStatus('auth-1', ORG, 'chan-1', 'active');
    expect(tables.channels![0]).toMatchObject({ status: 'active', archived_at: null });
  });

  it('refuses settings the type does not offer, and a class channel made here', async () => {
    const tables = setup();
    for (const refused of [
      payload({ purpose: 'announcements' }), // members can't post announcements
      payload({ purpose: 'learning-space' }),
      {
        ...payload({ purpose: 'support' }),
        postingPolicy: { kind: 'members-only' as const, allowThreads: false },
      },
    ]) {
      await expect(service.create('auth-1', ORG, refused)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(tables.channels).toHaveLength(1);
    await expect(
      service.update('auth-1', ORG, 'chan-1', payload({ purpose: 'announcements' })),
    ).rejects.toThrow('cannot become another type');
  });

  it('lets old settings stay while other things change, but not get worse', async () => {
    // Saved before announcements had rules: every member may post.
    const tables = setup('staff', { purpose: 'announcements' });
    const old = payload({ purpose: 'announcements', topic: 'Renamed' });
    await service.update('auth-1', ORG, 'chan-1', old);
    expect(tables.channels![0]).toMatchObject({ topic: 'Renamed' });
    await expect(
      service.update('auth-1', ORG, 'chan-1', {
        ...old,
        postingPolicy: { ...old.postingPolicy, kind: 'everyone' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.update('auth-1', ORG, 'chan-1', {
      ...old,
      postingPolicy: { ...old.postingPolicy, kind: 'staff-only' },
    });
    expect(tables.channels![0]).toMatchObject({ posting_policy_kind: 'staff-only' });
  });

  it('cannot reach a channel of another organization', async () => {
    setup('staff', { org_id: 'org-2' });
    await expect(service.remove('auth-1', ORG, 'chan-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('parseChannelPayload', () => {
  const id = '00000000-0000-4000-8000-0000000000a1';

  it('keeps valid settings and drops duplicate people', () => {
    expect(
      parseChannelPayload({
        ...payload({ topic: '  Year 4  ' }),
        participants: [{ profileId: id }, { profileId: id }],
      }),
    ).toMatchObject({
      basics: { topic: 'Year 4' },
      lifecycle: { status: 'active' },
      participants: [{ profileId: id, roleInChannel: null }],
    });
  });

  it('reads a membership, once per kind, and none as “keep it”', () => {
    expect(
      parseChannelPayload({
        ...payload(),
        participants: [],
        membership: {
          joinMode: 'open',
          audienceKinds: ['guardian', 'guardian', 'staff'],
        },
      }).membership,
    ).toEqual({ joinMode: 'open', audienceKinds: ['guardian', 'staff'] });
    expect(parseChannelPayload({ ...payload(), participants: [] }).membership).toBeNull();
  });

  it.each([
    ['no name', { basics: { ...payload().basics, topic: ' ' } }],
    ['an unknown purpose', { basics: { ...payload().basics, purpose: 'secret' } }],
    ['an unknown posting policy', { postingPolicy: { kind: 'nobody' } }],
    ['a person who is not an id', { participants: [{ profileId: 'x' }] }],
    ['an unknown role', { participants: [{ profileId: id, roleInChannel: 'king' }] }],
    ['an unknown feature', { capabilities: ['has_magic'] }],
    ['an unknown join mode', { membership: { joinMode: 'secret' } }],
    [
      'an unknown audience',
      { membership: { joinMode: 'open', audienceKinds: ['system'] } },
    ],
    [
      'an audience that is not a list',
      { membership: { joinMode: 'open', audienceKinds: 'all' } },
    ],
  ])('refuses %s', (_case, change) => {
    expect(() =>
      parseChannelPayload({ ...payload(), participants: [], ...change }),
    ).toThrow(BadRequestException);
  });
});
