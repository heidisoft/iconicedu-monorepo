import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OrgRolesService } from './org-roles.service';
import { createFakeSupabase, type FakeTables } from './org-roles.fake-supabase';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const ORG = 'org-1';
let tables: FakeTables;
const service = new OrgRolesService();

function member(id: string, ...roles: string[]) {
  tables.accounts!.push({
    id,
    auth_user_id: `auth-${id}`,
    org_id: ORG,
    email: `${id}@example.test`,
    status: 'active',
    deleted_at: null,
  });
  tables.profiles!.push({
    account_id: id,
    org_id: ORG,
    kind: roles[0] ?? 'guardian',
    display_name: id,
    created_at: '2026-01-01',
  });
  roles.forEach((role_key) =>
    tables.user_roles!.push({ org_id: ORG, account_id: id, role_key, deleted_at: null }),
  );
}

const activeRoles = (id: string) =>
  tables
    .user_roles!.filter((row) => row.account_id === id && row.deleted_at == null)
    .map((row) => row.role_key);

beforeEach(() => {
  tables = {
    accounts: [],
    profiles: [],
    user_roles: [],
    orgs: [
      { id: ORG, slug: 'acme', primary_owner_account_id: 'primary', deleted_at: null },
    ],
    org_member_custom_roles: [],
    org_custom_roles: [],
    org_billing_staff: [],
  };
  jest
    .mocked(createSupabaseServiceClient)
    .mockImplementation(() => createFakeSupabase(tables) as never);
  member('primary', 'owner');
  member('owner', 'owner');
  member('admin', 'admin');
  member('staff', 'staff');
  member('parent', 'guardian');
});

describe('OrgRolesService role assignment', () => {
  it('keeps built-in staff out of role management', async () => {
    await expect(service.overview('auth-staff', ORG)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.assignRole('auth-staff', ORG, 'staff', 'owner'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets admins manage staff and member roles but not admins or owners', async () => {
    await service.assignRole('auth-admin', ORG, 'parent', 'staff');
    expect(activeRoles('parent')).toContain('staff');
    await expect(
      service.assignRole('auth-admin', ORG, 'parent', 'admin'),
    ).rejects.toThrow('Only owners can add or remove admins.');
    await expect(
      service.assignRole('auth-admin', ORG, 'admin', 'owner'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.removeRole('auth-admin', ORG, 'owner', 'owner'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('stops admins changing an owner, even their member roles', async () => {
    tables.user_roles!.push({
      org_id: ORG,
      account_id: 'owner',
      role_key: 'educator',
      deleted_at: null,
    });
    await expect(
      service.removeRole('auth-admin', ORG, 'owner', 'educator'),
    ).rejects.toThrow("You cannot change an owner's roles.");
  });

  it('lets owners make admins, and only the primary owner make owners', async () => {
    await service.assignRole('auth-owner', ORG, 'staff', 'admin');
    expect(activeRoles('staff')).toContain('admin');
    await expect(service.assignRole('auth-owner', ORG, 'admin', 'owner')).rejects.toThrow(
      'Only the primary owner can add or remove owners.',
    );
    await service.assignRole('auth-primary', ORG, 'admin', 'owner');
    expect(activeRoles('admin')).toContain('owner');
  });

  it('never removes the primary owner or the last owner', async () => {
    await expect(
      service.removeRole('auth-primary', ORG, 'primary', 'owner'),
    ).rejects.toThrow('Transfer primary ownership before removing this owner.');
    await service.removeRole('auth-primary', ORG, 'owner', 'owner');
    expect(activeRoles('owner')).not.toContain('owner');

    tables.orgs![0]!.primary_owner_account_id = null;
    await expect(
      service.removeRole('auth-primary', ORG, 'primary', 'owner'),
    ).rejects.toThrow('An organization needs at least one owner.');
  });

  it('clears the custom role when the staff role goes', async () => {
    tables.org_custom_roles!.push({ id: 'role-1', org_id: ORG, name: 'Coordinator' });
    tables.org_member_custom_roles!.push({
      org_id: ORG,
      account_id: 'staff',
      custom_role_id: 'role-1',
    });
    await service.removeRole('auth-admin', ORG, 'staff', 'staff');
    expect(activeRoles('staff')).toEqual([]);
    expect(tables.org_member_custom_roles).toEqual([]);
  });

  it('refuses unknown members', async () => {
    await expect(
      service.assignRole('auth-admin', ORG, 'nobody', 'staff'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('OrgRolesService custom roles', () => {
  it('keeps only switches a custom role may hold and refuses duplicate names', async () => {
    const role = await service.createCustomRole('auth-admin', ORG, {
      name: ' Coordinator ',
      permissions: ['assessments.grade', 'roles.manage', 'nope'] as never,
    });
    expect(role).toMatchObject({
      name: 'Coordinator',
      permissions: ['assessments.view', 'assessments.grade'],
    });
    await expect(
      service.createCustomRole('auth-admin', ORG, {
        name: 'coordinator',
        permissions: [],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('gives custom roles to staff only', async () => {
    const role = await service.createCustomRole('auth-admin', ORG, {
      name: 'Finance',
      permissions: ['activity.view'],
    });
    await expect(
      service.setMemberCustomRole('auth-admin', ORG, 'parent', role.id),
    ).rejects.toThrow('Custom roles are for staff members.');
    await service.setMemberCustomRole('auth-admin', ORG, 'staff', role.id);
    expect(tables.org_member_custom_roles).toEqual([
      expect.objectContaining({ account_id: 'staff', custom_role_id: role.id }),
    ]);
    const overview = await service.overview('auth-admin', ORG);
    expect(overview.customRoles[0]).toMatchObject({ name: 'Finance', memberCount: 1 });
    expect(overview.members.find((m) => m.accountId === 'staff')).toMatchObject({
      customRoleId: role.id,
      permissions: ['activity.view'],
    });
  });

  it('limits what admins may change, and grants no billing outside roles', async () => {
    // A leftover row in the retired billing-grant table gives nothing.
    tables.org_billing_staff!.push({ org_id: ORG, account_id: 'admin' });
    const asOwner = await service.overview('auth-owner', ORG);
    const asAdmin = await service.overview('auth-admin', ORG);
    expect(
      asOwner.members
        .find((m) => m.accountId === 'admin')
        ?.permissions.some((key) => key.startsWith('billing.')),
    ).toBe(false);
    expect(asAdmin.viewer).toMatchObject({
      canManageAdmins: false,
      canManageOwners: false,
    });
  });
});

describe('OrgRolesService primary ownership', () => {
  it('moves only from the primary owner to another owner', async () => {
    await expect(
      service.transferPrimaryOwner('auth-owner', ORG, 'owner'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.transferPrimaryOwner('auth-primary', ORG, 'admin'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.transferPrimaryOwner('auth-primary', ORG, 'owner');
    expect(tables.orgs![0]!.primary_owner_account_id).toBe('owner');
  });
});

describe('OrgRolesService built-in roles', () => {
  it('lets owners narrow Staff, keeping view with any action', async () => {
    const staff = await service.setBuiltinRolePermissions('auth-owner', ORG, 'staff', [
      'classrooms.schedule',
    ]);
    expect(staff).toEqual({
      roleKey: 'staff',
      permissions: ['classrooms.view', 'classrooms.schedule'],
      customized: true,
    });
    const overview = await service.overview('auth-owner', ORG);
    expect(overview.viewer.canEditBuiltinRoles).toBe(true);
    expect(overview.builtinRoles.find((role) => role.roleKey === 'staff')).toEqual(staff);
    expect(overview.members.find((m) => m.accountId === 'staff')?.permissions).toEqual([
      'classrooms.view',
      'classrooms.schedule',
    ]);
  });

  it('keeps admins from changing the built-in roles', async () => {
    await expect(
      service.setBuiltinRolePermissions('auth-admin', ORG, 'staff', []),
    ).rejects.toThrow('Only owners can change the Admin and Staff roles.');
    await expect(
      service.resetBuiltinRolePermissions('auth-admin', ORG, 'admin'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await service.overview('auth-admin', ORG)).viewer.canEditBuiltinRoles).toBe(
      false,
    );
  });

  it('never takes roles & permissions away from Admin', async () => {
    const admin = await service.setBuiltinRolePermissions('auth-owner', ORG, 'admin', []);
    expect(admin.permissions).toEqual(['roles.manage']);
    await expect(service.overview('auth-admin', ORG)).resolves.toBeDefined();
  });

  it('resets a role to its default set', async () => {
    await service.setBuiltinRolePermissions('auth-owner', ORG, 'staff', []);
    const staff = await service.resetBuiltinRolePermissions('auth-owner', ORG, 'staff');
    expect(staff.customized).toBe(false);
    expect(staff.permissions).toContain('classrooms.schedule');
    expect(tables.org_builtin_role_permissions).toEqual([]);
  });
});

describe('OrgRolesService billing in roles', () => {
  const finance = (as: string, permissions: string[] = ['billing.refund']) =>
    service.createCustomRole(as, ORG, {
      name: 'Finance',
      permissions: permissions as never,
    });

  it('lets only owners put billing in a custom role', async () => {
    await expect(finance('auth-admin')).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    // The finance report shows the same money, so it follows the same rule.
    await expect(finance('auth-admin', ['reports.finance'])).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    await expect(finance('auth-admin', ['reports.tutors'])).resolves.toBeDefined();
    const role = await service.createCustomRole('auth-owner', ORG, {
      name: 'Refunds',
      permissions: ['billing.refund'],
    });
    expect(role.permissions).toEqual(['billing.view', 'billing.refund']);
    expect((await service.overview('auth-owner', ORG)).viewer.canChangeBilling).toBe(
      true,
    );
    expect((await service.overview('auth-admin', ORG)).viewer.canChangeBilling).toBe(
      false,
    );
  });

  it('lets admins edit the rest of a billing role but not its billing or the role', async () => {
    const role = await finance('auth-owner', ['billing.refund', 'activity.view']);
    const renamed = await service.updateCustomRole('auth-admin', ORG, role.id, {
      name: 'Finance team',
      permissions: ['billing.refund'],
    });
    expect(renamed.permissions).toEqual(['billing.view', 'billing.refund']);
    await expect(
      service.updateCustomRole('auth-admin', ORG, role.id, {
        name: 'Finance team',
        permissions: ['billing.view'],
      }),
    ).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    await expect(service.deleteCustomRole('auth-admin', ORG, role.id)).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    await expect(service.deleteCustomRole('auth-owner', ORG, role.id)).resolves.toEqual({
      status: 'deleted',
    });
  });

  it('lets only owners give or take away a role that carries billing', async () => {
    const role = await finance('auth-owner');
    await expect(
      service.setMemberCustomRole('auth-admin', ORG, 'staff', role.id),
    ).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    await service.setMemberCustomRole('auth-owner', ORG, 'staff', role.id);
    await expect(
      service.setMemberCustomRole('auth-admin', ORG, 'staff', null),
    ).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    await expect(service.removeRole('auth-admin', ORG, 'staff', 'staff')).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    const overview = await service.overview('auth-owner', ORG);
    expect(overview.members.find((m) => m.accountId === 'staff')?.permissions).toEqual([
      'billing.view',
      'billing.refund',
    ]);
  });

  it('makes Staff owner-only to hand out once an owner adds billing to it', async () => {
    await service.setBuiltinRolePermissions('auth-owner', ORG, 'staff', [
      'users.view',
      'billing.view',
    ]);
    await expect(
      service.assignRole('auth-admin', ORG, 'parent', 'staff'),
    ).rejects.toThrow(
      'Only owners can give or take away billing, finance report and Approve attendance permissions.',
    );
    await service.assignRole('auth-owner', ORG, 'parent', 'staff');
    expect(activeRoles('parent')).toContain('staff');
  });
});

describe('OrgRolesService access by workspace slug', () => {
  it("returns the caller's roles and permissions in the workspace the slug names", async () => {
    const owner = await service.meBySlug('auth-owner', 'acme');
    expect(owner.orgId).toBe(ORG);
    expect(owner.permissions).toContain('roles.manage');

    const staff = await service.meBySlug('auth-staff', 'acme');
    expect(staff.roles).toEqual(['staff']);
    expect(staff.permissions).not.toContain('roles.manage');
  });

  it('says which add-ons the workspace has on (ADR-040 §8)', async () => {
    tables.org_add_ons = [
      { org_id: ORG, add_on: 'tutor_gifts', enabled: true },
      { org_id: ORG, add_on: 'assessments', enabled: false },
    ];
    const staff = await service.meBySlug('auth-staff', 'acme');
    expect(staff.addOns).toEqual(['tutor_gifts']);
  });

  it('refuses people outside the workspace and unknown workspaces', async () => {
    await expect(service.meBySlug('auth-stranger', 'acme')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.meBySlug('auth-owner', 'nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
