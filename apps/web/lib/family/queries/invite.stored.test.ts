import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRow } from '@iconicedu/shared-types';

import { acceptFamilyInvite, createFamilyInvite } from './invite.query';
import { revokeFamilyInviteAction } from '@iconicedu/web/app/actions/family-invite';
import {
  createFakeSupabase,
  type FakeSupabase,
} from '@iconicedu/web/lib/testing/fake-supabase';

/**
 * Characterization (ADR-038 phase 2), written before family invites move to
 * apps/api: what the tables hold after a guardian sends, revokes and accepts
 * invites. `admin` stands for the service role, `session` for the guardian.
 */
let admin: FakeSupabase & { auth?: unknown };
let session: FakeSupabase & { auth?: unknown };
const inviteUserByEmail = vi.fn(async () => ({ error: null }));

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: () => admin,
}));
vi.mock('@iconicedu/web/lib/profile/queries/notification-defaults-seed.query', () => ({
  seedSignupDefaultNotificationPreferences: vi.fn(async () => ({ error: null })),
}));
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => session),
}));
vi.mock('@iconicedu/web/lib/family-view/actor-context', () => ({
  requireParentActorContext: vi.fn(async () => ({
    account: { id: 'mum', org_id: 'org-1' },
  })),
}));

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

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('WEB_URL', 'http://localhost:3000');
  inviteUserByEmail.mockClear();
});

describe('createFamilyInvite — a guardian invites a co-guardian', () => {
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
        profiles: admin.tables.profiles!,
        family_links: [],
        families: [],
      }),
      {},
    );
  });

  it('creates the invited account, a family named after the guardian, and a pending invite', async () => {
    const row = await createFamilyInvite({
      supabase: session as never,
      guardianAccountId: 'mum',
      orgId: 'org-1',
      invitedRole: 'guardian',
      invitedEmail: '  Dad@Example.TEST ',
      createdByAccountId: 'mum',
    });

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
  });

  it('reuses the family the guardian is already linked to', async () => {
    session.tables.family_links!.push({
      family_id: 'fam-linked',
      guardian_account_id: 'mum',
      org_id: 'org-1',
      deleted_at: null,
    });
    const row = await createFamilyInvite({
      supabase: session as never,
      guardianAccountId: 'mum',
      orgId: 'org-1',
      invitedRole: 'guardian',
      invitedEmail: 'dad@example.test',
      createdByAccountId: 'mum',
    });
    expect(row.family_id).toBe('fam-linked');
    expect(session.tables.families).toEqual([]);
  });
});

describe('revokeFamilyInviteAction', () => {
  beforeEach(() => {
    session = Object.assign(
      createFakeSupabase({
        family_link_invites: [
          invite({}),
          invite({ id: 'inv-dads', created_by_account_id: 'dad' }),
        ],
      }),
      { auth: { getUser: async () => ({ data: { user: { id: 'auth-mum' } } }) } },
    );
  });

  it('removes the guardian’s own invite and refuses anyone else’s', async () => {
    await revokeFamilyInviteAction({ inviteId: 'inv-1' });
    expect(session.tables.family_link_invites!.map((row) => row.id)).toEqual([
      'inv-dads',
    ]);

    await expect(revokeFamilyInviteAction({ inviteId: 'inv-dads' })).rejects.toThrow(
      'Invite not found.',
    );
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
    acceptFamilyInvite({ inviteId, account: account(who), adminClient: admin as never });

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
