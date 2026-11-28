import { ForbiddenException } from '@nestjs/common';
import { SpacesService } from './spaces.service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
jest.mock('@iconicedu/api/lib/supabase/session');

const classroom = (id: string, status = 'active', channelStatus = 'active') => ({
  channel_id: `channel-${id}`,
  learning_space_id: id,
  space: { id, title: `Class ${id}`, status, archived_at: null, deleted_at: null },
  channel: {
    id: `channel-${id}`,
    org_id: 'org',
    updated_at: '2026-11-28',
    status: channelStatus,
    deleted_at: null,
  },
});
function setup(
  options: {
    primaryRole?: string;
    role?: boolean;
    staffProfile?: boolean;
    signedIn?: boolean;
    orgMember?: boolean;
    memberships?: string[];
    rows?: ReturnType<typeof classroom>[];
    policyError?: boolean;
  } = {},
) {
  const queries: Array<{ table: string; calls: Record<string, jest.Mock> }> = [];
  const rows = options.rows ?? [classroom('one'), classroom('two', 'paused')];
  const from = jest.fn((table: string) => {
    const calls: Record<string, jest.Mock> = {};
    const query = { ...calls } as Record<string, unknown>;
    let range: [number, number] | undefined;
    const result = () => {
      if (table === 'learning_space_participants') {
        const own = calls.select.mock.calls.some(
          ([value]) => value === 'learning_space_id',
        );
        return {
          data: own
            ? (options.memberships ?? []).map((id) => ({ learning_space_id: id }))
            : [],
          error: null,
        };
      }
      if (table === 'learning_space_channels') {
        const scope = calls.in.mock.calls.find(
          ([key]) => key === 'learning_space_id',
        )?.[1] as string[] | undefined;
        const scoped = scope
          ? rows.filter((row) => scope.includes(row.learning_space_id))
          : rows;
        return {
          data: range ? scoped.slice(range[0], range[1] + 1) : scoped,
          error: null,
        };
      }
      return { data: [], error: null };
    };
    for (const method of ['select', 'eq', 'is', 'in', 'not', 'order', 'limit']) {
      calls[method] = jest.fn(() => query);
      query[method] = calls[method];
    }
    calls.range = jest.fn((start: number, end: number) => {
      range = [start, end];
      return query;
    });
    query.range = calls.range;
    query.maybeSingle = jest.fn(async () => ({
      data:
        table === 'accounts'
          ? options.orgMember === false
            ? null
            : { id: 'actual-account', primary_role: options.primaryRole ?? 'guardian' }
          : table === 'user_roles'
            ? options.role
              ? { id: 'role' }
              : null
            : table === 'profiles' && options.staffProfile
              ? { id: 'staff-profile' }
              : null,
      error:
        options.policyError && table === 'user_roles'
          ? { message: 'role lookup failed' }
          : null,
    }));
    query.then = (
      resolve: (value: unknown) => unknown,
      reject: (error: unknown) => unknown,
    ) => Promise.resolve(result()).then(resolve, reject);
    queries.push({ table, calls });
    return query;
  });
  jest.mocked(createSupabaseSessionClient).mockReturnValue({
    from,
    auth: {
      getUser: jest.fn(async () => ({
        data: { user: options.signedIn === false ? null : { id: 'auth-user' } },
        error: null,
      })),
    },
  } as never);
  return { service: new SpacesService(), queries };
}

it.each(['staff', 'admin', 'owner'])(
  '%s sees all current classrooms without participation',
  async (primaryRole) => {
    const { service, queries } = setup({ primaryRole });
    const result = await service.channels(
      'token',
      'org',
      'unjoined-profile',
      'spoofed-account',
    );
    expect(result.map((row) => row.id)).toEqual(['channel-one', 'channel-two']);
    expect(result.every((row) => row.is_learning_space)).toBe(true);
    const links = queries.find((query) => query.table === 'learning_space_channels')!;
    expect(links.calls.in).not.toHaveBeenCalled();
    expect(links.calls.eq).toHaveBeenCalledWith('org_id', 'org');
    for (const query of queries.filter((query) => query.table === 'channel_read_state')) {
      expect(query.calls.eq).toHaveBeenCalledWith('account_id', 'actual-account');
    }
  },
);
it.each([{ role: true }, { staffProfile: true }])(
  'recognizes staff through active role or profile fallback: %j',
  async (options) => {
    const { service } = setup(options);
    expect(await service.channels('token', 'org', 'profile', 'account')).toHaveLength(2);
  },
);
it.each(['guardian', 'educator', 'child'])(
  '%s stays limited to joined classrooms',
  async (primaryRole) => {
    const { service, queries } = setup({ primaryRole, memberships: ['one'] });
    expect(
      (await service.channels('token', 'org', 'staff-profile', 'account')).map(
        (row) => row.id,
      ),
    ).toEqual(['channel-one']);
    expect(
      queries.find((query) => query.table === 'learning_space_channels')!.calls.in,
    ).toHaveBeenCalledWith('learning_space_id', ['one']);
  },
);
it('returns no classrooms for an unjoined non-staff viewer', async () => {
  const { service } = setup();
  expect(await service.channels('token', 'org', 'profile', 'account')).toEqual([]);
});
it('excludes archived/deleted classrooms and inactive or missing channels', async () => {
  const deleted = classroom('deleted');
  deleted.space.deleted_at = '2026-11-28' as never;
  const archived = classroom('archived');
  archived.space.archived_at = '2026-11-28' as never;
  const missing = classroom('missing');
  missing.channel = null as never;
  const { service } = setup({
    primaryRole: 'staff',
    rows: [
      classroom('one'),
      classroom('paused', 'paused'),
      classroom('old', 'archived'),
      deleted,
      archived,
      classroom('inactive', 'active', 'archived'),
      missing,
    ],
  });
  expect(
    (await service.channels('token', 'org', 'profile', 'account')).map((row) => row.id),
  ).toEqual(['channel-one', 'channel-paused']);
});
it('pages beyond the directory row limit', async () => {
  const { service, queries } = setup({
    primaryRole: 'staff',
    rows: Array.from({ length: 501 }, (_, i) => classroom(String(i))),
  });
  expect(await service.channels('token', 'org', 'profile', 'account')).toHaveLength(501);
  expect(
    queries.find((query) => query.table === 'learning_space_channels')!.calls.range.mock
      .calls,
  ).toEqual([
    [0, 499],
    [500, 999],
  ]);
});
it.each([{ signedIn: false }, { orgMember: false }])(
  'rejects unauthorized organization access: %j',
  async (options) => {
    const { service, queries } = setup(options);
    await expect(
      service.channels('token', 'org', 'staff-profile', 'staff-account'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(queries.some((query) => query.table === 'learning_space_channels')).toBe(
      false,
    );
  },
);
it('does not broaden access when role lookup fails', async () => {
  const { service } = setup({ policyError: true });
  await expect(service.channels('token', 'org', 'profile', 'account')).rejects.toThrow();
});
