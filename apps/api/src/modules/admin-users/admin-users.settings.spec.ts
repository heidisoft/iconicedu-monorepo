import { BadRequestException, NotFoundException } from '@nestjs/common';
import { requireOrgPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { parseAdminUserSettings } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/team-access', () => ({
  requireOrgPermissionOn: jest.fn(),
}));

const ORG = '00000000-0000-4000-8000-000000000001';
const PROFILE = '00000000-0000-4000-8000-000000000002';
const ACCOUNT = '00000000-0000-4000-8000-000000000003';

type Call = { table: string; payload?: unknown; filters: unknown[][] };

function fakeSupabase(rows: unknown[] = [{ id: 'row' }]) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: rows, error: null }),
      update: (payload: unknown) => {
        call.payload = payload;
        return chain;
      },
      select: () => chain,
    };
    for (const filter of ['eq', 'is']) {
      chain[filter] = (...args: unknown[]) => {
        call.filters.push([filter, ...args]);
        return chain;
      };
    }
    return chain;
  };
  return { client: { from }, calls };
}

const service = new AdminUsersService();

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(requireOrgPermissionOn)
    .mockResolvedValue({ accountId: 'admin-account' } as never);
});

it('saves the currency on the account profile and the contact channels on the account', async () => {
  const { client, calls } = fakeSupabase();
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

  await service.saveUserSettings(
    'auth-user',
    ORG,
    ACCOUNT,
    parseAdminUserSettings({
      profileId: PROFILE,
      preferredCurrency: 'aud',
      preferredContactChannels: ['email', 'whatsapp', 'email'],
    }),
  );

  expect(requireOrgPermissionOn).toHaveBeenCalledWith('auth-user', ORG, 'users.update', {
    accountId: ACCOUNT,
  });
  expect(calls[0]).toMatchObject({
    table: 'profiles',
    payload: expect.objectContaining({ preferred_currency: 'AUD' }),
  });
  expect(calls[0]!.filters).toEqual(
    expect.arrayContaining([
      ['eq', 'id', PROFILE],
      ['eq', 'account_id', ACCOUNT],
      ['eq', 'org_id', ORG],
    ]),
  );
  expect(calls[1]).toMatchObject({
    table: 'accounts',
    payload: expect.objectContaining({
      preferred_contact_channels: ['email', 'whatsapp'],
    }),
  });
});

it('clears the currency with null', async () => {
  const { client, calls } = fakeSupabase();
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

  await service.saveUserSettings('auth-user', ORG, ACCOUNT, {
    profileId: PROFILE,
    preferredCurrency: null,
  });

  expect(calls).toHaveLength(1);
  expect(calls[0]!.payload).toEqual(
    expect.objectContaining({ preferred_currency: null }),
  );
});

it('rejects an unknown currency and a profile outside the account', async () => {
  jest
    .mocked(createSupabaseServiceClient)
    .mockReturnValue(fakeSupabase().client as never);
  await expect(
    service.saveUserSettings('auth-user', ORG, ACCOUNT, {
      profileId: PROFILE,
      preferredCurrency: 'ZZZ',
    }),
  ).rejects.toBeInstanceOf(BadRequestException);

  jest
    .mocked(createSupabaseServiceClient)
    .mockReturnValue(fakeSupabase([]).client as never);
  await expect(
    service.saveUserSettings('auth-user', ORG, ACCOUNT, {
      profileId: PROFILE,
      preferredCurrency: 'AUD',
    }),
  ).rejects.toBeInstanceOf(NotFoundException);
});

describe('parseAdminUserSettings', () => {
  it.each([
    [{}],
    [{ preferredContactChannels: ['pigeon'] }],
    [{ preferredCurrency: 42 }],
    [{ profileId: 'nope', preferredCurrency: 'AUD' }],
    [null],
  ])('rejects %p', (body) => {
    expect(() => parseAdminUserSettings(body)).toThrow(BadRequestException);
  });
});
