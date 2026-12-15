import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  BUILTIN_ROLE_PERMISSIONS,
  EDITABLE_BUILTIN_ROLE_KEYS,
  builtinRolePermissions,
  isBillingPermissionKey,
  normalizeCustomRolePermissions,
  resolveOrgPermissions,
  type BuiltinRoleOverrides,
  type EditableBuiltinRoleKey,
  type OrgBuiltinRoleVM,
  type OrgAccessVM,
  type OrgCustomRoleInput,
  type OrgCustomRoleVM,
  type OrgRoleMemberVM,
  type OrgRolesOverviewResponse,
  type RoleKey,
} from '@iconicedu/shared-types';
import {
  loadAccountRoles,
  loadBuiltinRoleOverrides,
  loadOrgAccess,
  requireOrgPermission,
} from '@iconicedu/api/lib/auth/org-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

type CustomRoleRow = {
  id: string;
  name: string;
  description: string | null;
  permissions: unknown;
  updated_at: string;
};

const ROLE_SELECT = 'id, name, description, permissions, updated_at';
const ROLE_ORDER: RoleKey[] = [
  'owner',
  'admin',
  'staff',
  'educator',
  'guardian',
  'child',
];

function fail(message: string): never {
  throw new InternalServerErrorException(message);
}

function displayName(input: {
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
}) {
  const name = input.display_name?.trim();
  if (name) return name;
  const full = [input.first_name?.trim(), input.last_name?.trim()]
    .filter(Boolean)
    .join(' ');
  return full || input.email?.trim() || 'Unknown user';
}

function toCustomRole(row: CustomRoleRow, memberCount: number): OrgCustomRoleVM {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    permissions: normalizeCustomRolePermissions(row.permissions),
    memberCount,
    updatedAt: row.updated_at,
  };
}

/** Owners can be managed only by the primary owner. */
function canManageOwners(actor: OrgAccessVM) {
  return actor.isPrimaryOwner;
}

function canManageAdmins(actor: OrgAccessVM) {
  return actor.roles.includes('owner');
}

/** Billing permissions are an owner's to give or take away, in any role. */
function canChangeBilling(actor: OrgAccessVM) {
  return actor.roles.includes('owner');
}

/** The billing permissions in a permission list, in catalogue order. */
function billingKeys(permissions: unknown): string[] {
  return normalizeCustomRolePermissions(permissions).filter(isBillingPermissionKey);
}

const BILLING_OWNER_ONLY = 'Only owners can give or take away billing permissions.';

/** Changing what every admin or staff member may do is an owner's decision. */
function canEditBuiltinRoles(actor: OrgAccessVM) {
  return actor.roles.includes('owner');
}

function toBuiltinRoles(overrides: BuiltinRoleOverrides): OrgBuiltinRoleVM[] {
  return EDITABLE_BUILTIN_ROLE_KEYS.map((roleKey) => ({
    roleKey,
    permissions: [...builtinRolePermissions(roleKey, overrides)],
    customized: overrides[roleKey] != null,
  }));
}

/**
 * Role assignments, custom roles and primary ownership (Slack/Brightbean style).
 * Everything here needs `roles.manage`; owners and admins carry extra rules:
 * only owners manage admins, only the primary owner manages owners.
 */
@Injectable()
export class OrgRolesService {
  me(authUserId: string, orgId: string) {
    return loadOrgAccess(authUserId, orgId);
  }

  /**
   * The caller's access in the workspace a web URL names. The web middleware asks
   * this before it renders an admin page, when it knows only the slug.
   */
  async meBySlug(authUserId: string, orgSlug: string) {
    const { data, error } = await createSupabaseServiceClient()
      .from('orgs')
      .select('id')
      .eq('slug', orgSlug)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (error) fail('Could not load the organization');
    if (!data) throw new NotFoundException('Organization not found');
    return loadOrgAccess(authUserId, data.id);
  }

  async overview(authUserId: string, orgId: string): Promise<OrgRolesOverviewResponse> {
    const actor = await requireOrgPermission(authUserId, orgId, 'roles.manage');
    const supabase = createSupabaseServiceClient();
    const viewerIsOwner = actor.roles.includes('owner');

    const [
      accounts,
      profiles,
      roles,
      assignments,
      billing,
      customRoles,
      org,
      builtinOverrides,
    ] = await Promise.all([
      supabase
        .from('accounts')
        .select('id, email')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .returns<Array<{ id: string; email: string | null }>>(),
      supabase
        .from('profiles')
        .select('account_id, kind, display_name, first_name, last_name, created_at')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .returns<
          Array<{
            account_id: string;
            kind: string | null;
            display_name: string | null;
            first_name: string | null;
            last_name: string | null;
            created_at: string;
          }>
        >(),
      supabase
        .from('user_roles')
        .select('account_id, role_key')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .returns<Array<{ account_id: string; role_key: RoleKey }>>(),
      supabase
        .from('org_member_custom_roles')
        .select('account_id, custom_role_id')
        .eq('org_id', orgId)
        .returns<Array<{ account_id: string; custom_role_id: string }>>(),
      viewerIsOwner
        ? supabase
            .from('org_billing_staff')
            .select('account_id')
            .eq('org_id', orgId)
            .returns<Array<{ account_id: string }>>()
        : Promise.resolve({ data: [] as Array<{ account_id: string }>, error: null }),
      supabase
        .from('org_custom_roles')
        .select(ROLE_SELECT)
        .eq('org_id', orgId)
        .order('name')
        .returns<CustomRoleRow[]>(),
      supabase
        .from('orgs')
        .select('primary_owner_account_id')
        .eq('id', orgId)
        .maybeSingle<{ primary_owner_account_id: string | null }>(),
      loadBuiltinRoleOverrides(supabase, orgId),
    ]);
    for (const response of [
      accounts,
      profiles,
      roles,
      assignments,
      billing,
      customRoles,
    ]) {
      if (response.error) fail('Could not load roles');
    }
    if (org.error) fail('Could not load the organization');

    const profileByAccount = new Map<string, NonNullable<typeof profiles.data>[number]>();
    (profiles.data ?? []).forEach((profile) => {
      const current = profileByAccount.get(profile.account_id);
      if (!current || current.created_at < profile.created_at) {
        profileByAccount.set(profile.account_id, profile);
      }
    });
    const rolesByAccount = new Map<string, Set<RoleKey>>();
    (roles.data ?? []).forEach(({ account_id, role_key }) => {
      const set = rolesByAccount.get(account_id) ?? new Set<RoleKey>();
      set.add(role_key);
      rolesByAccount.set(account_id, set);
    });
    const customRoleByAccount = new Map(
      (assignments.data ?? []).map((row) => [row.account_id, row.custom_role_id]),
    );
    const memberCount = new Map<string, number>();
    customRoleByAccount.forEach((roleId) =>
      memberCount.set(roleId, (memberCount.get(roleId) ?? 0) + 1),
    );
    const roleById = new Map((customRoles.data ?? []).map((row) => [row.id, row]));
    const billingAccounts = new Set((billing.data ?? []).map((row) => row.account_id));
    const primaryOwnerAccountId = org.data?.primary_owner_account_id ?? null;

    const members: OrgRoleMemberVM[] = (accounts.data ?? []).map((account) => {
      const profile = profileByAccount.get(account.id);
      const memberRoles = ROLE_ORDER.filter((role) =>
        rolesByAccount.get(account.id)?.has(role),
      );
      const customRoleId = memberRoles.includes('staff')
        ? (customRoleByAccount.get(account.id) ?? null)
        : null;
      const customRole = customRoleId ? roleById.get(customRoleId) : undefined;
      const billingGranted = billingAccounts.has(account.id);
      return {
        accountId: account.id,
        displayName: displayName({
          display_name: profile?.display_name ?? null,
          first_name: profile?.first_name ?? null,
          last_name: profile?.last_name ?? null,
          email: account.email,
        }),
        email: account.email,
        profileKind: profile?.kind ?? null,
        roles: memberRoles,
        isPrimaryOwner:
          memberRoles.includes('owner') && primaryOwnerAccountId === account.id,
        customRoleId,
        billingGranted,
        permissions: resolveOrgPermissions({
          roles: memberRoles,
          customRolePermissions: customRole ? (customRole.permissions as string[]) : null,
          builtinOverrides,
          billingGranted,
        }),
      };
    });
    members.sort((a, b) => a.displayName.localeCompare(b.displayName));

    return {
      members,
      customRoles: (customRoles.data ?? []).map((row) =>
        toCustomRole(row, memberCount.get(row.id) ?? 0),
      ),
      builtinRoles: toBuiltinRoles(builtinOverrides),
      primaryOwnerAccountId,
      viewer: {
        accountId: actor.accountId,
        canManageOwners: canManageOwners(actor),
        canManageAdmins: canManageAdmins(actor),
        canEditBuiltinRoles: canEditBuiltinRoles(actor),
        canChangeBilling: canChangeBilling(actor),
      },
    };
  }

  async assignRole(
    authUserId: string,
    orgId: string,
    accountId: string,
    roleKey: RoleKey,
  ): Promise<{ status: 'changed' | 'unchanged' }> {
    const actor = await requireOrgPermission(authUserId, orgId, 'roles.manage');
    const supabase = createSupabaseServiceClient();
    const targetRoles = await this.requireTarget(supabase, orgId, accountId);
    this.assertMayChange(actor, accountId, targetRoles, roleKey);
    if (targetRoles.includes(roleKey)) return { status: 'unchanged' };
    await this.assertStaffBillingUnchanged(supabase, actor, orgId, accountId, roleKey);

    const now = new Date().toISOString();
    const { error } = await supabase.from('user_roles').upsert(
      {
        org_id: orgId,
        account_id: accountId,
        role_key: roleKey,
        assigned_by: actor.accountId,
        assigned_at: now,
        updated_at: now,
        updated_by: actor.accountId,
        deleted_at: null,
        deleted_by: null,
      },
      { onConflict: 'org_id,account_id,role_key' },
    );
    if (error) fail('Could not assign the role');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'role.assigned',
      targetType: 'account',
      targetId: accountId,
      details: { roleKey },
    });
    return { status: 'changed' };
  }

  async removeRole(
    authUserId: string,
    orgId: string,
    accountId: string,
    roleKey: RoleKey,
  ): Promise<{ status: 'changed' | 'unchanged' }> {
    const actor = await requireOrgPermission(authUserId, orgId, 'roles.manage');
    const supabase = createSupabaseServiceClient();
    const targetRoles = await this.requireTarget(supabase, orgId, accountId);
    this.assertMayChange(actor, accountId, targetRoles, roleKey);
    if (!targetRoles.includes(roleKey)) return { status: 'unchanged' };
    await this.assertStaffBillingUnchanged(supabase, actor, orgId, accountId, roleKey);

    if (roleKey === 'owner') {
      const { data: org, error: orgError } = await supabase
        .from('orgs')
        .select('primary_owner_account_id')
        .eq('id', orgId)
        .maybeSingle<{ primary_owner_account_id: string | null }>();
      if (orgError) fail('Could not load the organization');
      if (org?.primary_owner_account_id === accountId) {
        throw new BadRequestException(
          'Transfer primary ownership before removing this owner.',
        );
      }
      const { count, error } = await supabase
        .from('user_roles')
        .select('account_id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .eq('role_key', 'owner')
        .is('deleted_at', null);
      if (error) fail('Could not count owners');
      if ((count ?? 0) <= 1) {
        throw new BadRequestException('An organization needs at least one owner.');
      }
    }
    if (accountId === actor.accountId && roleKey !== 'owner') {
      const remaining = targetRoles.filter((role) => role !== roleKey);
      const keepsRoles = resolveOrgPermissions({ roles: remaining }).includes(
        'roles.manage',
      );
      if (!keepsRoles) {
        throw new BadRequestException(
          'You cannot remove the role that lets you manage roles.',
        );
      }
    }

    const now = new Date().toISOString();
    const { error } = await supabase
      .from('user_roles')
      .update({
        deleted_at: now,
        deleted_by: actor.accountId,
        updated_at: now,
        updated_by: actor.accountId,
      })
      .eq('org_id', orgId)
      .eq('account_id', accountId)
      .eq('role_key', roleKey)
      .is('deleted_at', null);
    if (error) fail('Could not remove the role');

    if (roleKey === 'staff') {
      const { error: clearError } = await supabase
        .from('org_member_custom_roles')
        .delete()
        .eq('org_id', orgId)
        .eq('account_id', accountId);
      if (clearError) fail('Could not clear the custom role');
    }
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'role.removed',
      targetType: 'account',
      targetId: accountId,
      details: { roleKey },
    });
    return { status: 'changed' };
  }

  async setMemberCustomRole(
    authUserId: string,
    orgId: string,
    accountId: string,
    customRoleId: string | null,
  ): Promise<{ status: 'changed' }> {
    const actor = await this.requireCustomRoles(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const targetRoles = await this.requireTarget(supabase, orgId, accountId);
    if (!canChangeBilling(actor) && targetRoles.includes('staff')) {
      const [current, next] = await Promise.all([
        this.memberCustomRolePermissions(supabase, orgId, accountId),
        customRoleId ? this.customRolePermissions(supabase, orgId, customRoleId) : null,
      ]);
      const staffDefault = await this.staffDefaultPermissions(supabase, orgId);
      if (
        billingKeys(current ?? staffDefault).join() !==
        billingKeys(next ?? staffDefault).join()
      ) {
        throw new ForbiddenException(BILLING_OWNER_ONLY);
      }
    }

    if (customRoleId === null) {
      const { error } = await supabase
        .from('org_member_custom_roles')
        .delete()
        .eq('org_id', orgId)
        .eq('account_id', accountId);
      if (error) fail('Could not clear the custom role');
      await recordOrgAuditEvent(supabase, {
        orgId,
        actorAccountId: actor.accountId,
        action: 'custom_role.assigned',
        targetType: 'account',
        targetId: accountId,
        details: { customRoleId: null },
      });
      return { status: 'changed' };
    }

    if (!targetRoles.includes('staff')) {
      throw new BadRequestException('Custom roles are for staff members.');
    }
    if (targetRoles.includes('owner') || targetRoles.includes('admin')) {
      throw new BadRequestException(
        'Owners and admins already have every permission a custom role can give.',
      );
    }
    await this.requireCustomRole(supabase, orgId, customRoleId);
    const { error } = await supabase.from('org_member_custom_roles').upsert(
      {
        org_id: orgId,
        account_id: accountId,
        custom_role_id: customRoleId,
        assigned_by: actor.accountId,
        assigned_at: new Date().toISOString(),
      },
      { onConflict: 'org_id,account_id' },
    );
    if (error) fail('Could not assign the custom role');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'custom_role.assigned',
      targetType: 'account',
      targetId: accountId,
      details: { customRoleId },
    });
    return { status: 'changed' };
  }

  async createCustomRole(
    authUserId: string,
    orgId: string,
    input: OrgCustomRoleInput,
  ): Promise<OrgCustomRoleVM> {
    const actor = await this.requireCustomRoles(authUserId, orgId);
    if (!canChangeBilling(actor) && billingKeys(input.permissions).length) {
      throw new ForbiddenException(BILLING_OWNER_ONLY);
    }
    const supabase = createSupabaseServiceClient();
    const { data, error } = await supabase
      .from('org_custom_roles')
      .insert({
        org_id: orgId,
        ...this.customRoleValues(input),
        created_by: actor.accountId,
        updated_by: actor.accountId,
      })
      .select(ROLE_SELECT)
      .single<CustomRoleRow>();
    if (error?.code === '23505')
      throw new ConflictException('A role with that name exists.');
    if (error || !data) fail('Could not create the role');
    const role = toCustomRole(data, 0);
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'custom_role.created',
      targetType: 'custom_role',
      targetId: role.id,
      details: { name: role.name, permissions: role.permissions },
    });
    return role;
  }

  async updateCustomRole(
    authUserId: string,
    orgId: string,
    roleId: string,
    input: OrgCustomRoleInput,
  ): Promise<OrgCustomRoleVM> {
    const actor = await this.requireCustomRoles(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    if (!canChangeBilling(actor)) {
      const before = await this.customRolePermissions(supabase, orgId, roleId);
      if (before === null) throw new NotFoundException('Role not found');
      if (billingKeys(before).join() !== billingKeys(input.permissions).join()) {
        throw new ForbiddenException(BILLING_OWNER_ONLY);
      }
    }
    const { data, error } = await supabase
      .from('org_custom_roles')
      .update({
        ...this.customRoleValues(input),
        updated_by: actor.accountId,
        updated_at: new Date().toISOString(),
      })
      .eq('org_id', orgId)
      .eq('id', roleId)
      .select(ROLE_SELECT)
      .maybeSingle<CustomRoleRow>();
    if (error?.code === '23505')
      throw new ConflictException('A role with that name exists.');
    if (error) fail('Could not update the role');
    if (!data) throw new NotFoundException('Role not found');
    const { count } = await supabase
      .from('org_member_custom_roles')
      .select('account_id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .eq('custom_role_id', roleId);
    const role = toCustomRole(data, count ?? 0);
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'custom_role.updated',
      targetType: 'custom_role',
      targetId: role.id,
      details: { name: role.name, permissions: role.permissions },
    });
    return role;
  }

  async deleteCustomRole(
    authUserId: string,
    orgId: string,
    roleId: string,
  ): Promise<{ status: 'deleted' }> {
    const actor = await this.requireCustomRoles(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    if (!canChangeBilling(actor)) {
      const before = await this.customRolePermissions(supabase, orgId, roleId);
      if (before && billingKeys(before).length) {
        throw new ForbiddenException(BILLING_OWNER_ONLY);
      }
    }
    const { data, error } = await supabase
      .from('org_custom_roles')
      .delete()
      .eq('org_id', orgId)
      .eq('id', roleId)
      .select('id, name');
    if (error) fail('Could not delete the role');
    if (!data?.length) throw new NotFoundException('Role not found');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'custom_role.deleted',
      targetType: 'custom_role',
      targetId: roleId,
      details: { name: (data[0] as { name?: string }).name ?? null },
    });
    return { status: 'deleted' };
  }

  /**
   * Sets what everyone with the Admin or Staff role may do in this organization.
   * Roles & permissions stays fixed, so nobody can lock owners out. Only owners get
   * here, so billing permissions may be part of the set.
   */
  async setBuiltinRolePermissions(
    authUserId: string,
    orgId: string,
    roleKey: EditableBuiltinRoleKey,
    permissions: readonly string[],
  ): Promise<OrgBuiltinRoleVM> {
    const actor = await this.requireBuiltinRoleEditor(authUserId, orgId);
    const chosen = normalizeCustomRolePermissions(permissions);
    const supabase = createSupabaseServiceClient();
    const { error } = await supabase.from('org_builtin_role_permissions').upsert(
      {
        org_id: orgId,
        role_key: roleKey,
        permissions: chosen,
        updated_by: actor.accountId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'org_id,role_key' },
    );
    if (error) fail('Could not save the role permissions');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'builtin_role.updated',
      targetType: 'builtin_role',
      targetId: roleKey,
      details: { permissions: chosen },
    });
    return {
      roleKey,
      permissions: [...builtinRolePermissions(roleKey, { [roleKey]: chosen })],
      customized: true,
    };
  }

  /** Puts Admin or Staff back to the default permission set. */
  async resetBuiltinRolePermissions(
    authUserId: string,
    orgId: string,
    roleKey: EditableBuiltinRoleKey,
  ): Promise<OrgBuiltinRoleVM> {
    const actor = await this.requireBuiltinRoleEditor(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const { error } = await supabase
      .from('org_builtin_role_permissions')
      .delete()
      .eq('org_id', orgId)
      .eq('role_key', roleKey);
    if (error) fail('Could not reset the role permissions');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'builtin_role.reset',
      targetType: 'builtin_role',
      targetId: roleKey,
    });
    return {
      roleKey,
      permissions: [...BUILTIN_ROLE_PERMISSIONS[roleKey]],
      customized: false,
    };
  }

  async transferPrimaryOwner(
    authUserId: string,
    orgId: string,
    accountId: string,
  ): Promise<{ status: 'changed' }> {
    const actor = await requireOrgPermission(authUserId, orgId, 'roles.manage');
    if (!actor.isPrimaryOwner) {
      throw new ForbiddenException(
        'Only the primary owner can transfer primary ownership.',
      );
    }
    if (accountId === actor.accountId) {
      throw new BadRequestException('You are already the primary owner.');
    }
    const supabase = createSupabaseServiceClient();
    const targetRoles = await this.requireTarget(supabase, orgId, accountId);
    if (!targetRoles.includes('owner')) {
      throw new BadRequestException('Make this person an owner first.');
    }

    const { data: org, error: orgError } = await supabase
      .from('orgs')
      .select('primary_owner_account_id')
      .eq('id', orgId)
      .maybeSingle<{ primary_owner_account_id: string | null }>();
    if (orgError) fail('Could not load the organization');
    const current = org?.primary_owner_account_id ?? null;

    // Only moves from the owner we checked, so a concurrent transfer cannot be overwritten.
    let update = supabase
      .from('orgs')
      .update({ primary_owner_account_id: accountId })
      .eq('id', orgId);
    update = current
      ? update.eq('primary_owner_account_id', current)
      : update.is('primary_owner_account_id', null);
    const { data, error } = await update.select('id');
    if (error) fail('Could not transfer primary ownership');
    if (!data?.length) {
      throw new ConflictException('Primary ownership changed. Reload and try again.');
    }
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: actor.accountId,
      action: 'primary_owner.transferred',
      targetType: 'account',
      targetId: accountId,
      details: { previousAccountId: current },
    });
    return { status: 'changed' };
  }

  private async requireBuiltinRoleEditor(authUserId: string, orgId: string) {
    const actor = await requireOrgPermission(authUserId, orgId, 'roles.manage');
    if (!canEditBuiltinRoles(actor)) {
      throw new ForbiddenException('Only owners can change the Admin and Staff roles.');
    }
    return actor;
  }

  /** A custom role's stored permissions, or null when there is no such role. */
  private async customRolePermissions(
    supabase: ServiceClient,
    orgId: string,
    roleId: string,
  ): Promise<unknown> {
    const { data, error } = await supabase
      .from('org_custom_roles')
      .select('permissions')
      .eq('org_id', orgId)
      .eq('id', roleId)
      .maybeSingle<{ permissions: unknown }>();
    if (error) fail('Could not load the role');
    return data ? data.permissions : null;
  }

  /** The permissions of the custom role a member holds, or null with none. */
  private async memberCustomRolePermissions(
    supabase: ServiceClient,
    orgId: string,
    accountId: string,
  ): Promise<unknown> {
    const { data, error } = await supabase
      .from('org_member_custom_roles')
      .select('custom_role_id')
      .eq('org_id', orgId)
      .eq('account_id', accountId)
      .maybeSingle<{ custom_role_id: string }>();
    if (error) fail('Could not load the custom role');
    return data ? this.customRolePermissions(supabase, orgId, data.custom_role_id) : null;
  }

  private async staffDefaultPermissions(supabase: ServiceClient, orgId: string) {
    return builtinRolePermissions(
      'staff',
      await loadBuiltinRoleOverrides(supabase, orgId),
    );
  }

  /**
   * Adding or removing Staff gives or takes away whatever billing Staff carries for
   * this person (their custom role, or the organization's Staff set).
   */
  private async assertStaffBillingUnchanged(
    supabase: ServiceClient,
    actor: OrgAccessVM,
    orgId: string,
    accountId: string,
    roleKey: RoleKey,
  ) {
    if (roleKey !== 'staff' || canChangeBilling(actor)) return;
    const staff =
      (await this.memberCustomRolePermissions(supabase, orgId, accountId)) ??
      (await this.staffDefaultPermissions(supabase, orgId));
    if (billingKeys(staff).length) throw new ForbiddenException(BILLING_OWNER_ONLY);
  }

  private requireCustomRoles(authUserId: string, orgId: string) {
    return requireOrgPermission(authUserId, orgId, 'roles.manage');
  }

  private customRoleValues(input: OrgCustomRoleInput) {
    const name = input.name?.trim() ?? '';
    if (!name || name.length > 60) {
      throw new BadRequestException('Give the role a name of up to 60 characters.');
    }
    const description = input.description?.trim() || null;
    if (description && description.length > 280) {
      throw new BadRequestException('Keep the description to 280 characters.');
    }
    return {
      name,
      description,
      permissions: normalizeCustomRolePermissions(input.permissions),
    };
  }

  private async requireCustomRole(
    supabase: ServiceClient,
    orgId: string,
    roleId: string,
  ) {
    const { data, error } = await supabase
      .from('org_custom_roles')
      .select('id')
      .eq('org_id', orgId)
      .eq('id', roleId)
      .maybeSingle<{ id: string }>();
    if (error) fail('Could not load the role');
    if (!data) throw new NotFoundException('Role not found');
  }

  /** The target's active roles; refuses accounts outside the org or deleted. */
  private async requireTarget(
    supabase: ServiceClient,
    orgId: string,
    accountId: string,
  ): Promise<RoleKey[]> {
    const { data, error } = await supabase
      .from('accounts')
      .select('id')
      .eq('org_id', orgId)
      .eq('id', accountId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (error) fail('Could not load the member');
    if (!data) throw new NotFoundException('Member not found');
    return loadAccountRoles(supabase, orgId, accountId);
  }

  /**
   * Slack-style tiers: owners are managed by the primary owner, admins by owners, and
   * nobody below a member's tier may change that member's roles (except their own).
   */
  private assertMayChange(
    actor: OrgAccessVM,
    targetAccountId: string,
    targetRoles: RoleKey[],
    roleKey: RoleKey,
  ) {
    if (roleKey === 'owner' && !canManageOwners(actor)) {
      throw new ForbiddenException('Only the primary owner can add or remove owners.');
    }
    if (roleKey === 'admin' && !canManageAdmins(actor)) {
      throw new ForbiddenException('Only owners can add or remove admins.');
    }
    if (targetAccountId === actor.accountId) return;
    if (targetRoles.includes('owner') && !canManageOwners(actor)) {
      throw new ForbiddenException("You cannot change an owner's roles.");
    }
    if (targetRoles.includes('admin') && !canManageAdmins(actor)) {
      throw new ForbiddenException("Only owners can change an admin's roles.");
    }
  }
}
