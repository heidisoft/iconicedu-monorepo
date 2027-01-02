import {
  BILLING_PERMISSION_KEYS,
  isOwnerGrantedPermissionKey,
} from '@iconicedu/shared-types';
import { ForbiddenException } from '@nestjs/common';
import { loadOrgAccess, requireOrgPermission } from './org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  createFakeSupabase,
  type FakeTables,
} from '@iconicedu/api/modules/org-roles/org-roles.fake-supabase';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const ORG = 'org-1';
let tables: FakeTables;

const member = (id: string, ...roles: string[]) => {
  tables.accounts!.push({
    id,
    auth_user_id: `auth-${id}`,
    org_id: ORG,
    primary_role: null,
    status: 'active',
  });
  roles.forEach((role_key) =>
    tables.user_roles!.push({ org_id: ORG, account_id: id, role_key, deleted_at: null }),
  );
};

beforeEach(() => {
  tables = {
    accounts: [],
    user_roles: [],
    orgs: [{ id: ORG, primary_owner_account_id: 'owner' }],
    org_member_custom_roles: [],
    org_billing_staff: [],
  };
  jest
    .mocked(createSupabaseServiceClient)
    .mockReturnValue(createFakeSupabase(tables) as never);
  member('owner', 'owner');
  member('owner-2', 'owner');
  member('admin', 'admin');
  member('staff', 'staff');
  member('tutor', 'educator');
  member('parent', 'guardian');
});

describe('loadOrgAccess', () => {
  it('gives built-in staff the day-to-day areas and owners billing', async () => {
    expect((await loadOrgAccess('auth-staff', ORG)).permissions).toEqual([
      'users.view',
      'users.invite',
      'users.update',
      'users.remove',
      'classrooms.view',
      'classrooms.create',
      'classrooms.update',
      'classrooms.archive',
      'classrooms.schedule',
      'classrooms.attendance',
      'channels.view',
      'channels.create',
      'channels.update',
      'channels.archive',
      'channels.announce',
      'messages.view',
      'messages.audit',
      'messages.post',
      'messages.moderate',
      'messages.review',
      'support.answer',
      'sessions.host',
      'reports.view',
      'reports.sessions',
      'reports.people',
    ]);
    expect((await loadOrgAccess('auth-owner', ORG)).permissions).toEqual(
      expect.arrayContaining([...BILLING_PERMISSION_KEYS]),
    );
    const admin = await loadOrgAccess('auth-admin', ORG);
    expect(admin.permissions).toContain('roles.manage');
    expect(admin.permissions.filter(isOwnerGrantedPermissionKey)).toEqual([]);
  });

  it('grants billing only through roles, never from the retired billing grant', async () => {
    tables.org_billing_staff!.push({ org_id: ORG, account_id: 'admin' });
    tables.org_billing_staff!.push({ org_id: ORG, account_id: 'tutor' });
    expect(
      (await loadOrgAccess('auth-admin', ORG)).permissions.filter(
        isOwnerGrantedPermissionKey,
      ),
    ).toEqual([]);
    expect((await loadOrgAccess('auth-tutor', ORG)).permissions).toEqual([]);
  });

  it('replaces the staff set with a custom role', async () => {
    tables.org_member_custom_roles!.push({
      org_id: ORG,
      account_id: 'staff',
      custom_role_id: 'role-1',
      org_custom_roles: {
        id: 'role-1',
        name: 'Coordinator',
        permissions: [
          'assessments.grade',
          'billing.manage',
          'billing.refund',
          'roles.manage',
        ],
      },
    });
    const access = await loadOrgAccess('auth-staff', ORG);
    expect(access.customRole).toEqual({ id: 'role-1', name: 'Coordinator' });
    // Roles never come from a custom role; billing does, key by key (the retired
    // `billing.manage` is dropped, never read as full access).
    expect(access.permissions).toEqual([
      'assessments.view',
      'assessments.grade',
      'billing.view',
      'billing.refund',
    ]);
  });

  it('marks the primary owner, and every owner while none is on record', async () => {
    expect((await loadOrgAccess('auth-owner', ORG)).isPrimaryOwner).toBe(true);
    expect((await loadOrgAccess('auth-owner-2', ORG)).isPrimaryOwner).toBe(false);
    tables.orgs![0]!.primary_owner_account_id = null;
    expect((await loadOrgAccess('auth-owner-2', ORG)).isPrimaryOwner).toBe(true);
    expect((await loadOrgAccess('auth-admin', ORG)).isPrimaryOwner).toBe(false);
  });

  it('gives tutors, parents and students no admin permission', async () => {
    for (const id of ['tutor', 'parent']) {
      expect((await loadOrgAccess(`auth-${id}`, ORG)).permissions).toEqual([]);
    }
  });

  it('refuses people outside the organization', async () => {
    await expect(loadOrgAccess('auth-stranger', ORG)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('a suspended account', () => {
  it('keeps its roles but may use no permission', async () => {
    tables.accounts!.find(({ id }) => id === 'staff')!.status = 'suspended';
    const access = await loadOrgAccess('auth-staff', ORG);
    expect(access.roles).toEqual(['staff']);
    expect(access.permissions).toEqual([]);
  });
});

describe('requireOrgPermission', () => {
  it('names the missing permission', async () => {
    await expect(
      requireOrgPermission('auth-staff', ORG, 'settings.general'),
    ).rejects.toThrow('General settings permission required');
    await expect(
      requireOrgPermission('auth-staff', ORG, 'classrooms.schedule'),
    ).resolves.toMatchObject({ accountId: 'staff' });
  });
});

describe('editable built-in roles', () => {
  it('applies the organization’s own Staff set', async () => {
    tables.org_builtin_role_permissions = [
      { org_id: ORG, role_key: 'staff', permissions: ['classrooms.attendance'] },
    ];
    expect((await loadOrgAccess('auth-staff', ORG)).permissions).toEqual([
      'classrooms.view',
      'classrooms.attendance',
    ]);
    await expect(
      requireOrgPermission('auth-staff', ORG, 'classrooms.schedule'),
    ).rejects.toThrow('Change schedules permission required');
  });

  it('keeps roles & permissions on Admin even when the set is emptied', async () => {
    tables.org_builtin_role_permissions = [
      { org_id: ORG, role_key: 'admin', permissions: [] },
    ];
    expect((await loadOrgAccess('auth-admin', ORG)).permissions).toEqual([
      'roles.manage',
    ]);
  });

  it('reads a legacy custom role key as every classroom action', async () => {
    tables.org_custom_roles = [
      { id: 'role-1', org_id: ORG, name: 'Old', permissions: ['classrooms.manage'] },
    ];
    tables.org_member_custom_roles!.push({
      org_id: ORG,
      account_id: 'staff',
      custom_role_id: 'role-1',
      org_custom_roles: { id: 'role-1', name: 'Old', permissions: ['classrooms.manage'] },
    });
    expect((await loadOrgAccess('auth-staff', ORG)).permissions).toContain(
      'classrooms.schedule',
    );
  });
});
