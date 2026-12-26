import type { AccountRow } from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import type { NotificationPreferencesService } from '@iconicedu/api/modules/notification-preferences/notification-preferences.service';
import type { FamilyChildInvitesService } from './family-child-invites.service';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import { acceptFamilyInvite, FamilyInvitesService } from './family-invites.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * Ported from apps/web `lib/family/queries/invite.stored.test.ts` (ADR-038
 * phase 2): what the tables hold after a guardian sends, revokes and accepts
 * invites. `admin` stands for the service role, `session` for the guardian.
 */
let admin: FakeSupabase & { auth?: unknown };
let session: FakeSupabase & { auth?: unknown };
const inviteUserByEmail = jest.fn(async () => ({ error: null }));
const seedDefaults = jest.fn(async () => ({ success: true }));
const childSend = jest.fn(async () => ({ id: 'child-invite' }));
const service = new FamilyInvitesService(
  { send: childSend } as unknown as FamilyChildInvitesService,
  { seedDefaults } as unknown as NotificationPreferencesService,
);

const account = (overrides: Partial<AccountRow>) =>
  ({ org_id: 'org-1', deleted_at: null, ...overrides }) as AccountRow;
const invite = (overrides: Record<string, unknown>) => ({
  id: 'inv-1',
  org_id: 'org-1',
  family_id: 'fam-1',
  invited_role: 'child',
  invited_email: 'kid@example.test',
  invited_phone_e164: null,
  status: 'pending',
  created_by_account_id: 'mum',
  max_uses: 1,
  uses: 0,
  deleted_at: null,
  ...overrides,
});
const MUM = {
  id: 'mum',
  org_id: 'org-1',
  auth_user_id: 'auth-mum',
  email: 'mum@example.test',
  deleted_at: null,
};

beforeEach(() => {
  process.env.WEB_URL = 'http://localhost:3000';
  inviteUserByEmail.mockClear();
  seedDefaults.mockClear();
  childSend.mockClear();
  (createSupabaseServiceClient as jest.Mock).mockImplementation(() => admin);
  (createSupabaseSessionClient as jest.Mock).mockImplementation(() => session);
});

describe('send — a guardian invites a co-guardian', () => {
  beforeEach(() => {
    admin = Object.assign(
      createFakeSupabase({
        accounts: [],
        profiles: [
          {
            id: 'mum-profile',
            account_id: 'mum',
            org_id: 'org-1',
            last_name: 'Silva',
            deleted_at: null,
          },
        ],
        orgs: [{ id: 'org-1', slug: 'academy', deleted_at: null }],
      }),
      { auth: { admin: { inviteUserByEmail } } },
    );
    session = Object.assign(
      createFakeSupabase({
        accounts: [MUM],
        profiles: admin.tables.profiles!,
        family_links: [],
        families: [],
        family_link_invites: [],
      }),
      {},
    );
  });

  const sendGuardian = (invitedEmail: string) =>
    service.send('auth-mum', 'token', {
      orgId: 'org-1',
      invitedRole: 'guardian',
      invitedEmail,
    });

  it('creates the invited account, a family named after the guardian, and a pending invite', async () => {
    const vm = await sendGuardian('  Dad@Example.TEST ');

    expect(admin.tables.accounts).toEqual([
      expect.objectContaining({ org_id: 'org-1', email: 'dad@example.test' }),
    ]);
    expect(admin.tables.profiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'guardian',
          status: 'invited',
          display_name: 'Invited guardian',
        }),
      ]),
    );
    expect(session.tables.families).toEqual([
      expect.objectContaining({
        org_id: 'org-1',
        display_name: "Silva's Family",
        created_by: 'mum',
      }),
    ]);
    expect(inviteUserByEmail).toHaveBeenCalledWith('dad@example.test', {
      redirectTo: expect.stringContaining('academy'),
    });
    const row = session.tables.family_link_invites![0]!;
    expect(row).toMatchObject({
      org_id: 'org-1',
      family_id: session.tables.families![0]!.id,
      invited_role: 'guardian',
      invited_email: 'dad@example.test',
      status: 'pending',
      max_uses: 1,
      uses: 0,
      created_by_account_id: 'mum',
    });
    const days = (new Date(row.expires_at as string).getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(7);
    expect(vm).toMatchObject({ id: row.id, invitedRole: 'guardian', status: 'pending' });
  });

  it('reuses the family the guardian is already linked to', async () => {
    session.tables.family_links!.push({
      family_id: 'fam-linked',
      guardian_account_id: 'mum',
      org_id: 'org-1',
      deleted_at: null,
    });
    const vm = await sendGuardian('dad@example.test');
    expect(vm.familyId).toBe('fam-linked');
    expect(session.tables.families).toEqual([]);
  });

  it('refuses someone with no account in the organization', async () => {
    session.tables.accounts = [];
    await expect(sendGuardian('dad@example.test')).rejects.toThrow('Account not found');
    expect(admin.tables.accounts).toEqual([]);
  });
});

describe('send — a child invite', () => {
  beforeEach(() => {
    admin = createFakeSupabase({
      profiles: [
        { id: 'kid-profile', account_id: 'kid', org_id: 'org-1', deleted_at: null },
      ],
    });
    session = createFakeSupabase({ accounts: [MUM] });
  });

  it('goes the hardened child-invite way, naming the child by profile', async () => {
    await service.send('auth-mum', 'token', {
      orgId: 'org-1',
      invitedRole: 'child',
      invitedEmail: 'kid@example.test',
      targetAccountId: 'kid',
    });
    expect(childSend).toHaveBeenCalledTimes(1);
    expect(childSend).toHaveBeenCalledWith('token', {
      invitedEmail: 'kid@example.test',
      targetProfileId: 'kid-profile',
    });
  });

  it('sends a new child invite with no target', async () => {
    await service.send('auth-mum', 'token', {
      orgId: 'org-1',
      invitedRole: 'child',
      invitedEmail: 'kid@example.test',
    });
    expect(childSend).toHaveBeenCalledTimes(1);
    expect(childSend).toHaveBeenCalledWith('token', {
      invitedEmail: 'kid@example.test',
    });
  });
});

describe('revoke', () => {
  beforeEach(() => {
    session = createFakeSupabase({
      accounts: [MUM],
      family_link_invites: [
        invite({}),
        invite({ id: 'inv-dads', created_by_account_id: 'dad' }),
      ],
    });
  });

  it('removes the guardian’s own invite and refuses anyone else’s', async () => {
    await service.revoke('auth-mum', 'token', { orgId: 'org-1', inviteId: 'inv-1' });
    expect(session.tables.family_link_invites!.map((row) => row.id)).toEqual([
      'inv-dads',
    ]);

    await expect(
      service.revoke('auth-mum', 'token', { orgId: 'org-1', inviteId: 'inv-dads' }),
    ).rejects.toThrow('Invite not found.');
    expect(session.tables.family_link_invites).toHaveLength(1);
  });
});

describe('acceptFamilyInvite', () => {
  beforeEach(() => {
    admin = createFakeSupabase({
      family_link_invites: [
        invite({}),
        invite({
          id: 'inv-guardian',
          invited_role: 'guardian',
          invited_email: 'dad@example.test',
        }),
        invite({
          id: 'inv-phone',
          invited_email: null,
          invited_phone_e164: '+94770000000',
        }),
        invite({ id: 'inv-used', status: 'accepted' }),
      ],
      family_links: [],
    });
  });
  const accept = (inviteId: string, who: Partial<AccountRow>) =>
    acceptFamilyInvite(admin as never, { inviteId, account: account(who) });

  it('links an accepted child invite to the guardian who sent it', async () => {
    const vm = await accept('inv-1', { id: 'kid', email: 'KID@example.test ' });

    expect(vm).toMatchObject({
      id: 'inv-1',
      status: 'accepted',
      acceptedByAccountId: 'kid',
    });
    expect(admin.tables.family_links).toEqual([
      expect.objectContaining({
        org_id: 'org-1',
        family_id: 'fam-1',
        guardian_account_id: 'mum',
        child_account_id: 'kid',
        relation: 'guardian',
      }),
    ]);
  });

  it('matches on phone when the invite has no email', async () => {
    await expect(
      accept('inv-phone', { id: 'kid', phone_e164: ' +94770000000 ' }),
    ).resolves.toMatchObject({
      status: 'accepted',
    });
  });

  it('accepts a guardian invite without adding a child link', async () => {
    await accept('inv-guardian', { id: 'dad', email: 'dad@example.test' });
    expect(admin.tables.family_links).toEqual([]);
    expect(admin.tables.family_link_invites![1]?.status).toBe('accepted');
  });

  it('refuses someone the invite was not for, and an invite already used', async () => {
    await expect(
      accept('inv-1', { id: 'stranger', email: 'other@example.test' }),
    ).rejects.toThrow('This invite is not associated with your account.');
    await expect(
      accept('inv-used', { id: 'kid', email: 'kid@example.test' }),
    ).rejects.toThrow('Invite not found.');
    expect(admin.tables.family_links).toEqual([]);
    expect(admin.tables.family_link_invites![0]?.status).toBe('pending');
  });
});

// Ported from apps/web `lib/family/queries/invite.query.test.ts`.
it('does not create a family link when an invite is revoked during acceptance', async () => {
  const maybeSingle = jest
    .fn()
    .mockResolvedValueOnce({
      data: {
        id: 'invite',
        org_id: 'org',
        family_id: 'family',
        created_by_account_id: 'parent',
        invited_email: 'child@example.invalid',
        invited_role: 'child',
        status: 'pending',
      },
      error: null,
    })
    .mockResolvedValueOnce({ data: null, error: null });
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    maybeSingle,
  };
  const from = jest.fn().mockReturnValue(query);
  await expect(
    acceptFamilyInvite({ from } as never, {
      inviteId: 'invite',
      account: {
        id: 'child',
        org_id: 'org',
        email: 'child@example.invalid',
      } as AccountRow,
    }),
  ).rejects.toThrow('Invitation is no longer available.');
  expect(from).not.toHaveBeenCalledWith('family_links');
});

describe('autoAccept — the sidebar accepts invites meant for the caller', () => {
  beforeEach(() => {
    const kid = {
      id: 'kid',
      org_id: 'org-1',
      auth_user_id: 'auth-kid',
      email: 'kid@example.test',
      phone_e164: null,
      deleted_at: null,
    };
    session = createFakeSupabase({
      accounts: [kid],
      family_link_invites: [
        invite({}),
        invite({ id: 'inv-other', invited_email: 'other@example.test' }),
      ],
    });
    admin = createFakeSupabase({
      family_link_invites: session.tables.family_link_invites!,
      family_links: [],
    });
  });

  it('accepts only the pending invites that match the caller’s email or phone', async () => {
    const accepted = await service.autoAccept('auth-kid', 'token', 'org-1');
    expect(accepted.map((vm) => vm.id)).toEqual(['inv-1']);
    expect(admin.tables.family_links).toEqual([
      expect.objectContaining({ child_account_id: 'kid', relation: 'guardian' }),
    ]);
    expect(admin.tables.family_link_invites![1]?.status).toBe('pending');
  });

  it('keeps going past an invite it cannot accept', async () => {
    admin.failNextWrite('family_link_invites', { message: 'boom' });
    await expect(service.autoAccept('auth-kid', 'token', 'org-1')).resolves.toEqual([]);
  });
});
