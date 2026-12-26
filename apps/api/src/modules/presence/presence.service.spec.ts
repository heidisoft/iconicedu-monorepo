import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PresenceService, customStateColumns } from './presence.service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const getUser = jest.fn();
const upsert = jest.fn();
/** Row returned by maybeSingle() for each table the ownership check reads. */
let rows: Record<string, unknown>;

function query(table: string) {
  const chain = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    is: jest.fn(() => chain),
    maybeSingle: jest.fn(async () => ({ data: rows[table] ?? null, error: null })),
  };
  return chain;
}

const service = new PresenceService();
const body = { orgId: 'org-1', profileId: 'profile-own', status: 'online' };

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: 'auth-user-1' } }, error: null });
  upsert.mockResolvedValue({ error: null });
  rows = {
    accounts: { id: 'account-1' },
    profiles: { account_id: 'account-1' },
    family_links: null,
  };
  jest.mocked(createSupabaseSessionClient).mockReturnValue({
    auth: { getUser },
  } as unknown as ReturnType<typeof createSupabaseSessionClient>);
  jest.mocked(createSupabaseServiceClient).mockReturnValue({
    from: jest.fn((table: string) =>
      table === 'profile_presence' ? { upsert } : query(table),
    ),
  } as unknown as ReturnType<typeof createSupabaseServiceClient>);
});

it('records presence for the signed-in user’s own profile', async () => {
  await expect(service.update('token', body)).resolves.toEqual({ success: true });
  expect(createSupabaseSessionClient).toHaveBeenCalledWith('token');
  expect(upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      org_id: 'org-1',
      profile_id: 'profile-own',
      display_status: 'online',
      live_status: 'in_class',
    }),
    { onConflict: 'org_id,profile_id' },
  );
});

it('lets a guardian report presence for a linked child (family view)', async () => {
  rows.profiles = { account_id: 'child-account' };
  rows.family_links = { id: 'link-1' };
  await expect(
    service.update('token', { ...body, profileId: 'profile-child' }),
  ).resolves.toEqual({ success: true });
});

it("refuses to set another user's presence", async () => {
  rows.profiles = { account_id: 'someone-else' };
  await expect(
    service.update('token', { ...body, profileId: 'profile-victim' }),
  ).rejects.toBeInstanceOf(ForbiddenException);
  expect(upsert).not.toHaveBeenCalled();
});

it('refuses when Supabase does not verify the token (forged JWT)', async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: { message: 'bad jwt' } });
  await expect(service.update('forged', body)).rejects.toBeInstanceOf(ForbiddenException);
  expect(upsert).not.toHaveBeenCalled();
});

it('refuses when the user has no account in the org', async () => {
  rows.accounts = null;
  await expect(service.update('token', body)).rejects.toBeInstanceOf(ForbiddenException);
  expect(upsert).not.toHaveBeenCalled();
});

it.each([
  { ...body, status: 'in_class' },
  { ...body, status: '' },
  { ...body, profileId: '' },
  { ...body, orgId: undefined as unknown as string },
])('rejects malformed updates %#', async (input) => {
  await expect(service.update('token', input)).rejects.toBeInstanceOf(
    BadRequestException,
  );
  expect(getUser).not.toHaveBeenCalled();
});

describe('customStateColumns', () => {
  it('writes only the custom status keys the body has, trimmed', () => {
    expect(customStateColumns({ status: 'online' } as never)).toEqual({});
    expect(
      customStateColumns({
        stateText: '  In a meeting ',
        stateEmoji: '📅',
        stateExpiresAt: '2026-02-16T12:00:00Z',
      } as never),
    ).toEqual({
      state_text: 'In a meeting',
      state_emoji: '📅',
      state_expires_at: '2026-02-16T12:00:00.000Z',
    });
    expect(
      customStateColumns({ stateText: '  ', stateExpiresAt: 'soon' } as never),
    ).toEqual({
      state_text: null,
      state_expires_at: null,
    });
  });

  it('clears all three when asked, and refuses text that is too long or not text', () => {
    expect(customStateColumns({ clearState: true, stateText: 'x' } as never)).toEqual({
      state_text: null,
      state_emoji: null,
      state_expires_at: null,
    });
    expect(() => customStateColumns({ stateText: 'x'.repeat(101) } as never)).toThrow(
      'Status text is too long.',
    );
    expect(() => customStateColumns({ stateEmoji: 5 } as never)).toThrow(
      'Invalid presence update.',
    );
  });
});
