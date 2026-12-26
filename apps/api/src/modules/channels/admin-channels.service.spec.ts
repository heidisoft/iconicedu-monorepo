import { BadRequestException } from '@nestjs/common';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { parseAdminChannelListQuery } from './admin-channels.dto';
import {
  AdminChannelsService,
  participantDisplayName,
  toSearchTerm,
} from './admin-channels.service';

// ADR-040 §8: every add-on on, unless a test switches one off.
jest.mock('@iconicedu/api/lib/org/add-ons', () =>
  jest.requireActual('../../../test/add-ons-mock').addOnsModule(),
);
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/require-admin-account', () => ({
  requireAdminAccount: jest.fn(),
}));

const ORG = '00000000-0000-4000-8000-000000000001';
const MAYA = '00000000-0000-4000-8000-0000000000a1';
const LEO = '00000000-0000-4000-8000-0000000000a2';

type Call = { table: string; filters: Array<[string, ...unknown[]]> };

/** A Supabase stand-in that records each query's filters and answers per table. */
function fakeSupabase(answers: Record<string, (call: Call) => unknown>) {
  const calls: Call[] = [];
  const signed: string[][] = [];
  const from = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        resolve(answers[table]?.(call) ?? { data: [], error: null }),
    };
    for (const op of ['select', 'eq', 'is', 'in', 'or', 'order', 'range', 'limit']) {
      chain[op] = (...args: unknown[]) => {
        call.filters.push([op, ...args]);
        return chain;
      };
    }
    chain.returns = () => chain;
    return chain;
  };
  const storage = {
    from: () => ({
      createSignedUrls: async (paths: string[]) => {
        signed.push(paths);
        return { data: paths.map((path) => ({ path, signedUrl: `signed:${path}` })) };
      },
    }),
  };
  return { client: { from, storage }, calls, signed };
}

const channel = (id: string, topic: string, kind = 'channel') => ({
  id,
  org_id: ORG,
  kind,
  topic,
  purpose: 'general',
  status: 'active',
  visibility: 'private',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const filtersOf = (calls: Call[], table: string) =>
  calls.filter((call) => call.table === table).map((call) => call.filters);

describe('AdminChannelsService.list', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (requireAdminAccount as jest.Mock).mockResolvedValue({ accountId: 'acc' });
  });

  function setup(overrides: Record<string, (call: Call) => unknown> = {}) {
    const fake = fakeSupabase({
      channels: () => ({
        data: [channel('c1', 'Direct message', 'dm'), channel('c2', 'General')],
        count: 12,
        error: null,
      }),
      channel_members: (call) =>
        call.filters.some(([op, column]) => op === 'in' && column === 'channel_id')
          ? {
              data: [
                { channel_id: 'c1', profile_id: MAYA },
                { channel_id: 'c1', profile_id: LEO },
                { channel_id: 'c2', profile_id: MAYA },
              ],
              error: null,
            }
          : { data: [{ channel_id: 'c9' }], error: null },
      profiles: () => ({
        data: [
          {
            id: MAYA,
            kind: 'guardian',
            display_name: null,
            first_name: 'Maya',
            last_name: 'Chen',
            avatar_source: 'upload',
            avatar_url: `${ORG}/maya.jpg`,
            ui_theme_key: 'rose',
          },
          {
            id: LEO,
            kind: 'child',
            display_name: 'Leo',
            first_name: null,
            last_name: null,
            avatar_source: 'seed',
            avatar_url: 'https://cdn.example.invalid/leo.svg',
            ui_theme_key: null,
          },
        ],
        error: null,
      }),
      ...overrides,
    });
    (createSupabaseServiceClient as jest.Mock).mockReturnValue(fake.client);
    return fake;
  }

  it('checks admin access, pages in the database and adds members to that page only', async () => {
    const fake = setup();

    const result = await new AdminChannelsService().list('user-1', ORG, { page: 2 });

    expect(requireAdminAccount).toHaveBeenCalledWith('user-1', ORG, 'channels.view');
    const [channelQuery] = filtersOf(fake.calls, 'channels');
    expect(channelQuery).toContainEqual(['range', 10, 19]);
    expect(channelQuery).toContainEqual(['eq', 'org_id', ORG]);
    expect(result).toMatchObject({ total: 12, page: 2, pageSize: 10, pageCount: 2 });
    // Members are looked up for the two channels on this page, not the whole org.
    expect(filtersOf(fake.calls, 'channel_members')[0]).toContainEqual([
      'in',
      'channel_id',
      ['c1', 'c2'],
    ]);
    expect(result.rows[0]).toMatchObject({ id: 'c1', participantCount: 2 });
    expect(result.rows[0].participantDetails).toEqual([
      {
        id: MAYA,
        displayName: 'Maya C.',
        kind: 'guardian',
        avatarUrl: `signed:${ORG}/maya.jpg`,
        themeKey: 'rose',
      },
      {
        id: LEO,
        displayName: 'Leo',
        kind: 'child',
        avatarUrl: 'https://cdn.example.invalid/leo.svg',
        themeKey: null,
      },
    ]);
    // Uploaded avatars are signed together, in one storage request.
    expect(fake.signed).toEqual([[`${ORG}/maya.jpg`]]);
  });

  it('filters by type, status and purpose in the query', async () => {
    const fake = setup();

    await new AdminChannelsService().list('user-1', ORG, {
      kind: 'group_dm',
      status: 'archived',
      purpose: 'announcements',
    });

    const [channelQuery] = filtersOf(fake.calls, 'channels');
    expect(channelQuery).toContainEqual(['eq', 'kind', 'group_dm']);
    expect(channelQuery).toContainEqual(['eq', 'status', 'archived']);
    expect(channelQuery).toContainEqual(['eq', 'purpose', 'announcements']);
  });

  it('treats classroom channels as a purpose or a classroom primary entity', async () => {
    const fake = setup();

    await new AdminChannelsService().list('user-1', ORG, { purpose: 'learning-space' });

    expect(filtersOf(fake.calls, 'channels')[0]).toContainEqual([
      'or',
      'purpose.eq.learning-space,primary_entity_kind.eq.learning_space',
    ]);
  });

  it('searches topics and member names, combining OR groups into one filter', async () => {
    const fake = setup();

    await new AdminChannelsService().list('user-1', ORG, {
      purpose: 'learning-space',
      search: 'maya',
    });

    const [profileSearch] = filtersOf(fake.calls, 'profiles');
    expect(profileSearch).toContainEqual([
      'or',
      'display_name.ilike.%maya%,first_name.ilike.%maya%,last_name.ilike.%maya%',
    ]);
    const ors = filtersOf(fake.calls, 'channels')[0].filter(([op]) => op === 'or');
    expect(ors).toEqual([
      [
        'or',
        'and(or(purpose.eq.learning-space,primary_entity_kind.eq.learning_space),or(topic.ilike.%maya%,purpose.ilike.%maya%,kind.ilike.%maya%,id.in.(c9)))',
      ],
    ]);
  });

  it('returns an empty page without querying channels when the participant is in none', async () => {
    const fake = setup({ channel_members: () => ({ data: [], error: null }) });

    const result = await new AdminChannelsService().list('user-1', ORG, {
      participantId: MAYA,
    });

    expect(result).toEqual({ rows: [], total: 0, page: 1, pageSize: 10, pageCount: 1 });
    expect(filtersOf(fake.calls, 'channels')).toEqual([]);
  });

  it('refuses callers who are not org admins', async () => {
    setup();
    (requireAdminAccount as jest.Mock).mockRejectedValue(new Error('Forbidden'));

    await expect(new AdminChannelsService().list('user-1', ORG, {})).rejects.toThrow(
      'Forbidden',
    );
  });
});

describe('toSearchTerm', () => {
  it('strips characters that would break or widen a PostgREST filter', () => {
    expect(toSearchTerm('a,b) or(id.eq.1)%_')).toBe('a b or id eq 1');
    expect(toSearchTerm('   ')).toBeNull();
    expect(toSearchTerm(undefined)).toBeNull();
  });
});

describe('participantDisplayName', () => {
  const base = {
    id: 'p',
    kind: 'guardian',
    display_name: null,
    first_name: null,
    last_name: null,
    avatar_source: null,
    avatar_url: null,
    ui_theme_key: null,
  };
  it('prefers the display name, then "First L.", then the first name', () => {
    expect(participantDisplayName({ ...base, display_name: ' Ms Denise ' })).toBe(
      'Ms Denise',
    );
    expect(
      participantDisplayName({ ...base, first_name: 'Maya', last_name: 'chen' }),
    ).toBe('Maya C.');
    expect(participantDisplayName({ ...base, first_name: 'Maya' })).toBe('Maya');
    expect(participantDisplayName(base)).toBe('User');
  });
});

describe('parseAdminChannelListQuery', () => {
  it('accepts known filters and defaults the page', () => {
    expect(
      parseAdminChannelListQuery({
        kind: 'dm',
        purpose: 'support',
        status: 'active',
        search: '  maya ',
        participantId: MAYA,
      }),
    ).toEqual({
      page: 1,
      kind: 'dm',
      purpose: 'support',
      status: 'active',
      search: 'maya',
      participantId: MAYA,
    });
  });

  it.each([
    [{ page: '0' }],
    [{ page: 'two' }],
    [{ kind: 'everything' }],
    [{ purpose: 'secret' }],
    [{ status: 'deleted' }],
    [{ participantId: 'not-a-uuid' }],
    [{ search: 'x'.repeat(101) }],
    [{ kind: ['dm', 'channel'] }],
  ])('rejects %p', (query) => {
    expect(() => parseAdminChannelListQuery(query)).toThrow(BadRequestException);
  });
});
