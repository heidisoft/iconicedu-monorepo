import { ForbiddenException } from '@nestjs/common';
import { ChannelsService } from './channels.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
jest.mock('@iconicedu/api/lib/supabase/service');
jest.mock('@iconicedu/api/lib/supabase/session');
import { loadOrgMemberPolicies } from '@iconicedu/api/lib/org/member-policies';
import { normalizeOrgMemberPolicies } from '@iconicedu/shared-types';
jest.mock('@iconicedu/api/lib/org/member-policies');
const orgId = '00000000-0000-4000-8000-000000000001';
const profileId = '00000000-0000-4000-8000-000000000002';
const candidate = (
  id: string,
  kind: string,
  name: Partial<Record<'display_name' | 'first_name' | 'last_name', string | null>> = {
    display_name: id,
  },
) => ({ id, kind, display_name: null, first_name: null, last_name: null, ...name });
function setup(
  kind: string,
  candidates: ReturnType<typeof candidate>[],
  authorized = true,
  staffRole = false,
) {
  const actor = { id: profileId, org_id: orgId, account_id: 'account', kind };
  const profileResults = [actor, actor];
  const chains: Record<string, jest.Mock>[] = [];
  const rpc = jest.fn().mockImplementation((_name, args) =>
    Promise.resolve({
      data:
        args.p_contact_profile_id !== 'former-parent' &&
        args.p_educator_profile_id !== 'former-tutor',
      error: null,
    }),
  );
  const from = jest.fn((table: string) => {
    const chain: Record<string, jest.Mock> = {};
    for (const method of ['select', 'eq', 'is', 'in', 'neq', 'not', 'order', 'limit'])
      chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(async () => ({
      data:
        table === 'profiles'
          ? profileResults.shift()
          : table === 'accounts' && authorized && !chain.in.mock.calls.length
            ? { id: 'account' }
            : table === 'user_roles' && staffRole
              ? { id: 'role' }
              : null,
      error: null,
    }));
    chain.range = jest.fn(async () => ({ data: candidates, error: null }));
    chains.push(chain);
    return chain;
  });
  jest.mocked(createSupabaseServiceClient).mockReturnValue({ from, rpc } as never);
  jest.mocked(createSupabaseSessionClient).mockReturnValue({
    auth: {
      getUser: jest.fn(async () => ({
        data: { user: { id: 'auth-user' } },
        error: null,
      })),
    },
  } as never);
  const service = new ChannelsService({} as never, {} as never);
  return { service, rpc, chains };
}
it('staff can discover all parents and tutors without a class check', async () => {
  const { service, rpc, chains } = setup('staff', [
    candidate('parent', 'guardian'),
    candidate('tutor', 'educator'),
  ]);
  expect(
    await service.getDirectMessageContacts('token', { orgId, profileId }),
  ).toHaveLength(2);
  expect(rpc).not.toHaveBeenCalled();
  expect(chains.at(-1)?.in).toHaveBeenCalledWith('kind', ['guardian', 'educator']);
  expect(chains.at(-1)?.eq).toHaveBeenCalledWith('org_id', orgId);
  expect(chains.at(-1)?.is).toHaveBeenCalledWith('deleted_at', null);
});
it('lists colleagues only when staff ask for them', async () => {
  const staff = setup('staff', [candidate('colleague', 'staff')]);
  expect(
    await staff.service.getDirectMessageContacts('token', {
      orgId,
      profileId,
      includeAll: true,
    }),
  ).toEqual([{ id: 'colleague', kind: 'staff', name: 'colleague' }]);
  expect(staff.chains.at(-1)?.in).toHaveBeenCalledWith('kind', [
    'guardian',
    'educator',
    'staff',
  ]);
});
it('leaves out unfinished signups and nameless profiles', async () => {
  const { service, rpc, chains } = setup('staff', [
    candidate('parent', 'guardian'),
    candidate('first-last', 'educator', { first_name: 'Ada', last_name: 'Lovelace' }),
    candidate('nameless', 'guardian', { display_name: '  ', first_name: null }),
  ]);
  expect(await service.getDirectMessageContacts('token', { orgId, profileId })).toEqual([
    { id: 'first-last', kind: 'educator', name: 'Ada Lovelace' },
    { id: 'parent', kind: 'guardian', name: 'parent' },
  ]);
  const directory = chains.at(-1)!;
  expect(directory.select.mock.calls[0][0]).toContain('!inner');
  expect(directory.not).toHaveBeenCalledWith(
    'account.onboarding_completed_at',
    'is',
    null,
  );
  expect(directory.is).toHaveBeenCalledWith('account.deleted_at', null);
  expect(rpc).not.toHaveBeenCalled();
});
it('skips the class check for nameless profiles', async () => {
  const { service, rpc } = setup('educator', [
    candidate('nameless', 'guardian', { display_name: null }),
  ]);
  expect(await service.getDirectMessageContacts('token', { orgId, profileId })).toEqual(
    [],
  );
  expect(rpc).not.toHaveBeenCalled();
});
it('tutors only discover parents with an active class', async () => {
  const { service, chains } = setup('educator', [
    candidate('parent', 'guardian'),
    candidate('former-parent', 'guardian'),
  ]);
  expect(
    (await service.getDirectMessageContacts('token', { orgId, profileId })).map(
      (c) => c.id,
    ),
  ).toEqual(['parent']);
  expect(chains.at(-1)?.in).toHaveBeenCalledWith('kind', ['guardian']);
});
it('parents only discover tutors with an active class', async () => {
  const { service, chains } = setup('guardian', [
    candidate('tutor', 'educator'),
    candidate('former-tutor', 'educator'),
  ]);
  expect(
    (await service.getDirectMessageContacts('token', { orgId, profileId })).map(
      (c) => c.id,
    ),
  ).toEqual(['tutor']);
  expect(chains.at(-1)?.in).toHaveBeenCalledWith('kind', ['educator']);
});
it('rejects another account profile before reading the directory', async () => {
  const { service, chains } = setup('staff', [], false);
  await expect(
    service.getDirectMessageContacts('token', { orgId, profileId }),
  ).rejects.toBeInstanceOf(ForbiddenException);
  expect(chains.every((chain) => chain.range.mock.calls.length === 0)).toBe(true);
});
it('returns students nothing unless everyone is asked for, as released mobile builds expect', async () => {
  const { service } = setup('child', []);
  expect(await service.getDirectMessageContacts('token', { orgId, profileId })).toEqual(
    [],
  );
});

it('fails closed when the active-class policy cannot be checked', async () => {
  const { service, rpc } = setup('educator', [candidate('parent', 'guardian')]);
  rpc.mockResolvedValue({ data: null, error: { message: 'policy check failed' } });
  await expect(
    service.getDirectMessageContacts('token', { orgId, profileId }),
  ).rejects.toThrow();
});
it('validates identifiers before accessing the directory', async () => {
  const { service, chains } = setup('staff', []);
  await expect(
    service.getDirectMessageContacts('token', { orgId: 'invalid', profileId }),
  ).rejects.toThrow();
  expect(chains).toHaveLength(0);
});

describe('everyone a tutor, parent or student may message', () => {
  const people = [
    candidate('tutor', 'educator'),
    candidate('parent', 'guardian'),
    candidate('student', 'child'),
    candidate('colleague', 'staff'),
    candidate('stranger', 'guardian'),
  ];
  const connected = ['tutor', 'parent', 'student', 'colleague'];
  async function contactIds(
    kind: string,
    messaging = {},
    { staffRole = false, ids = connected } = {},
  ) {
    jest.mocked(loadOrgMemberPolicies).mockResolvedValue({
      ...normalizeOrgMemberPolicies({ messaging }),
      updatedAt: null,
    });
    const { service, rpc, chains } = setup(kind, people, true, staffRole);
    rpc.mockResolvedValue({ data: ids, error: null });
    const contacts = await service.getDirectMessageContacts('token', {
      orgId,
      profileId,
      includeAll: true,
    });
    expect(rpc.mock.calls).toEqual([
      [
        'direct_message_connected_profile_ids',
        { p_org_id: orgId, p_profile_id: profileId },
      ],
    ]);
    return { ids: contacts.map(({ id }) => id), chains };
  }

  it.each(['educator', 'guardian', 'child'])(
    'lists only people connected to a %s',
    async (kind) => {
      expect((await contactIds(kind, { studentDirectMessages: 'anyone' })).ids).toEqual([
        'colleague',
        'parent',
        'student',
        'tutor',
      ]);
    },
  );

  it('follows the messaging rules', async () => {
    expect((await contactIds('educator', { tutorDirectMessages: false })).ids).toEqual([
      'colleague',
      'parent',
      'student',
    ]);
    const student = (rule: string) =>
      contactIds('child', { studentDirectMessages: rule }).then(({ ids }) => ids);
    expect(await student('tutors_and_family')).toEqual(['parent', 'tutor']);
    expect(await student('none')).toEqual([]);
  });

  it('does not read the directory for someone with no connections', async () => {
    const { ids, chains } = await contactIds('guardian', {}, { ids: [] });
    expect(ids).toEqual([]);
    expect(chains.every((chain) => chain.range.mock.calls.length === 0)).toBe(true);
  });

  it('lists a tutor with a staff role only people they could really message', async () => {
    const { ids } = await contactIds('educator', {}, { staffRole: true, ids: [] });
    expect(ids).toEqual(['colleague', 'tutor']);
  });

  it('fails closed when the connections cannot be read', async () => {
    const { service, rpc } = setup('child', people);
    rpc.mockResolvedValue({ data: null, error: { message: 'failed' } });
    await expect(
      service.getDirectMessageContacts('token', { orgId, profileId, includeAll: true }),
    ).rejects.toThrow();
  });
});
