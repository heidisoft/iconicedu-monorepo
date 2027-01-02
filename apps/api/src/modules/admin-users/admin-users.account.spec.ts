import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { loadAccountRoles } from '@iconicedu/api/lib/auth/org-access';
import { requireOrgPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { parseAdminAccountUpdate } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  loadAccountRoles: jest.fn(),
  loadOrgAccess: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/team-access', () => ({
  holdsPermissionOn: jest.fn(),
  requireOrgPermissionOn: jest.fn(),
}));

const ORG = '00000000-0000-4000-8000-000000000001';
const ACCOUNT = '00000000-0000-4000-8000-000000000003';

type Call = { table: string; op: string; payload?: unknown; filters: unknown[][] };

/**
 * A Supabase stand-in: `accounts` selects answer with `target` first and then
 * `conflict` (the duplicate email check); writes succeed.
 */
function fakeSupabase(target: unknown, conflict: unknown = null) {
  const calls: Call[] = [];
  const accountReads = [target, conflict];
  const updateUserById = jest.fn().mockResolvedValue({ error: null });
  const from = (table: string) => {
    const call: Call = { table, op: 'select', filters: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: null, error: null }),
      maybeSingle: async () => ({
        data: table === 'accounts' ? accountReads.shift() : null,
        error: null,
      }),
      select: () => chain,
      update: (payload: unknown) => {
        call.op = 'update';
        call.payload = payload;
        return chain;
      },
      upsert: (payload: unknown) => {
        call.op = 'upsert';
        call.payload = payload;
        return chain;
      },
    };
    for (const filter of ['eq', 'is', 'neq', 'ilike', 'limit']) {
      chain[filter] = (...args: unknown[]) => {
        call.filters.push([filter, ...args]);
        return chain;
      };
    }
    return chain;
  };
  return { client: { from, auth: { admin: { updateUserById } } }, calls, updateUserById };
}

const student = {
  id: ACCOUNT,
  auth_user_id: null,
  email: null,
  phone_e164: null,
  whatsapp_e164: null,
  primary_role: null,
  role_status: 'unassigned',
};
const member = { ...student, auth_user_id: 'auth-target', email: 'old@example.com' };

const body = (overrides: Record<string, unknown> = {}) => ({
  email: '',
  displayName: 'Nimal',
  firstName: 'Nimal',
  lastName: 'Perera',
  primaryRole: 'unassigned',
  roleStatus: 'unassigned',
  ...overrides,
});

const service = new AdminUsersService();

async function rejection(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error,
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireOrgPermissionOn).mockResolvedValue({
    accountId: 'staff-account',
    roles: ['staff'],
    permissions: ['users.update'],
  } as never);
  jest.mocked(loadAccountRoles).mockResolvedValue([]);
});

it('saves a student who has no email and cannot sign in', async () => {
  const { client, calls, updateUserById } = fakeSupabase(student);
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

  await service.updateAccount('auth-user', ORG, ACCOUNT, parseAdminAccountUpdate(body()));

  expect(requireOrgPermissionOn).toHaveBeenCalledWith('auth-user', ORG, 'users.update', {
    accountId: ACCOUNT,
  });
  const accountUpdate = calls.find((c) => c.table === 'accounts' && c.op === 'update');
  expect(accountUpdate?.payload).toMatchObject({ email: null });
  // No duplicate check for an empty email, and nobody's sign-in changes.
  expect(calls.filter((c) => c.table === 'accounts' && c.op === 'select')).toHaveLength(
    1,
  );
  expect(updateUserById).not.toHaveBeenCalled();
  expect(calls.find((c) => c.table === 'profiles')?.payload).toMatchObject({
    display_name: 'Nimal',
    last_name: 'Perera',
  });
});

it('requires an email for an account that signs in, pointing at the field', async () => {
  const { client } = fakeSupabase(member);
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

  const error = await rejection(
    service.updateAccount('auth-user', ORG, ACCOUNT, parseAdminAccountUpdate(body())),
  );
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as BadRequestException).getResponse()).toMatchObject({ field: 'email' });
});

it('refuses an email another account uses', async () => {
  const { client } = fakeSupabase(member, { id: 'other' });
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

  const error = await rejection(
    service.updateAccount(
      'auth-user',
      ORG,
      ACCOUNT,
      parseAdminAccountUpdate(body({ email: 'taken@example.com' })),
    ),
  );
  expect(error).toBeInstanceOf(ConflictException);
  expect((error as ConflictException).getResponse()).toMatchObject({ field: 'email' });
});

it('moves the sign-in to a changed email and resets a changed number', async () => {
  const { client, calls, updateUserById } = fakeSupabase(member);
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

  await service.updateAccount(
    'auth-user',
    ORG,
    ACCOUNT,
    parseAdminAccountUpdate(
      body({ email: ' New@Example.com ', phoneE164: '+14155550123' }),
    ),
  );

  expect(updateUserById).toHaveBeenCalledWith('auth-target', {
    email: 'new@example.com',
  });
  expect(
    calls.find((c) => c.table === 'accounts' && c.op === 'update')?.payload,
  ).toMatchObject({
    email: 'new@example.com',
    phone_e164: '+14155550123',
    phone_verified: false,
  });
});

it("keeps staff from editing an admin's details", async () => {
  const { client } = fakeSupabase(member);
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  jest.mocked(loadAccountRoles).mockResolvedValue(['admin']);

  await expect(
    service.updateAccount(
      'auth-user',
      ORG,
      ACCOUNT,
      parseAdminAccountUpdate(body({ email: 'old@example.com' })),
    ),
  ).rejects.toBeInstanceOf(ForbiddenException);
});

it('names the field when an email or number is malformed', () => {
  for (const [input, field] of [
    [{ email: 'not-an-email' }, 'email'],
    [{ phoneE164: '0412' }, 'phoneE164'],
    [{ whatsappE164: '12' }, 'whatsappE164'],
  ] as const) {
    try {
      parseAdminAccountUpdate(body(input));
      throw new Error('expected a rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({ field });
    }
  }
});

it('lets a team edit details, but not change a role or approval (ADR-037)', async () => {
  jest.mocked(requireOrgPermissionOn).mockResolvedValue({
    accountId: 'pod-account',
    roles: ['staff'],
    permissions: [],
  } as never);
  const { client } = fakeSupabase(student);
  jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  await expect(
    service.updateAccount('auth-user', ORG, ACCOUNT, parseAdminAccountUpdate(body())),
  ).resolves.toEqual({ success: true });

  const again = fakeSupabase(student);
  jest.mocked(createSupabaseServiceClient).mockReturnValue(again.client as never);
  const error = await rejection(
    service.updateAccount(
      'auth-user',
      ORG,
      ACCOUNT,
      parseAdminAccountUpdate(body({ primaryRole: 'guardian', roleStatus: 'active' })),
    ),
  );
  expect(error).toBeInstanceOf(ForbiddenException);
  expect(again.calls.some((c) => c.op === 'update')).toBe(false);
});
