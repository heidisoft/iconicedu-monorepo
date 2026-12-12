import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  isEditableBuiltinRoleKey,
  resolveOrgPermissions,
  type BuiltinRoleOverrides,
  type OrgAccessVM,
  type OrgPermissionKey,
  type RoleKey,
} from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

const ROLE_KEYS: readonly RoleKey[] = [
  'owner',
  'admin',
  'staff',
  'educator',
  'guardian',
  'child',
];

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

function fail(message: string): never {
  throw new InternalServerErrorException(message);
}

/** Active roles for one account; unknown keys are ignored. */
export async function loadAccountRoles(
  supabase: ServiceClient,
  orgId: string,
  accountId: string,
): Promise<RoleKey[]> {
  const { data, error } = await supabase
    .from('user_roles')
    .select('role_key')
    .eq('org_id', orgId)
    .eq('account_id', accountId)
    .is('deleted_at', null)
    .returns<Array<{ role_key: string | null }>>();
  if (error) fail('Could not load roles');
  const roles = new Set<RoleKey>();
  (data ?? []).forEach(({ role_key }) => {
    if (role_key && (ROLE_KEYS as readonly string[]).includes(role_key)) {
      roles.add(role_key as RoleKey);
    }
  });
  return ROLE_KEYS.filter((role) => roles.has(role));
}

/** An organization's own Admin and Staff permission sets, where it has changed them. */
export async function loadBuiltinRoleOverrides(
  supabase: ServiceClient,
  orgId: string,
): Promise<BuiltinRoleOverrides> {
  const { data, error } = await supabase
    .from('org_builtin_role_permissions')
    .select('role_key, permissions')
    .eq('org_id', orgId)
    .returns<Array<{ role_key: string; permissions: unknown }>>();
  if (error) fail('Could not load role permissions');
  const overrides: BuiltinRoleOverrides = {};
  (data ?? []).forEach(({ role_key, permissions }) => {
    if (isEditableBuiltinRoleKey(role_key) && Array.isArray(permissions)) {
      overrides[role_key] = permissions as string[];
    }
  });
  return overrides;
}

/**
 * The caller's roles and permissions in an org. Members without an admin role get an
 * empty permission list rather than an error, so menus can ask safely.
 */
export async function loadOrgAccess(
  authUserId: string,
  orgId: string,
  options: { includePrimaryRole?: boolean } = {},
): Promise<OrgAccessVM> {
  const supabase = createSupabaseServiceClient();
  const { data: account, error: accountError } = await supabase
    .from('accounts')
    .select('id, primary_role')
    .eq('auth_user_id', authUserId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string; primary_role: string | null }>();
  if (accountError) fail(accountError.message);
  if (!account) throw new ForbiddenException('Not a member of this organization');
  return resolveAccountAccess(supabase, orgId, account, options);
}

/**
 * Roles and permissions for a known account. `includePrimaryRole` also counts
 * `accounts.primary_role`, for checks that have always honoured it (assessments).
 */
export async function resolveAccountAccess(
  supabase: ServiceClient,
  orgId: string,
  account: { id: string; primary_role?: string | null },
  options: { includePrimaryRole?: boolean } = {},
): Promise<OrgAccessVM> {
  const [roles, org, customRole, billing, builtinOverrides] = await Promise.all([
    loadAccountRoles(supabase, orgId, account.id),
    supabase
      .from('orgs')
      .select('primary_owner_account_id')
      .eq('id', orgId)
      .maybeSingle<{ primary_owner_account_id: string | null }>(),
    supabase
      .from('org_member_custom_roles')
      .select('custom_role_id, org_custom_roles!inner(id, name, permissions)')
      .eq('org_id', orgId)
      .eq('account_id', account.id)
      .maybeSingle<{
        custom_role_id: string;
        org_custom_roles:
          | { id: string; name: string; permissions: unknown }
          | Array<{ id: string; name: string; permissions: unknown }>;
      }>(),
    supabase
      .from('org_billing_staff')
      .select('account_id, accounts!inner(status)')
      .eq('org_id', orgId)
      .eq('account_id', account.id)
      .eq('accounts.status', 'active')
      .maybeSingle(),
    loadBuiltinRoleOverrides(supabase, orgId),
  ]);
  if (org.error) fail('Could not load the organization');
  if (customRole.error) fail('Could not load the custom role');
  if (billing.error) fail('Billing permission check failed');

  const primaryRole = account.primary_role;
  if (
    options.includePrimaryRole &&
    primaryRole &&
    (ROLE_KEYS as readonly string[]).includes(primaryRole) &&
    !roles.includes(primaryRole as RoleKey)
  ) {
    roles.push(primaryRole as RoleKey);
  }

  const role = Array.isArray(customRole.data?.org_custom_roles)
    ? customRole.data?.org_custom_roles[0]
    : customRole.data?.org_custom_roles;
  const activeCustomRole = role && roles.includes('staff') ? role : null;
  // With no primary owner on record (none existed at backfill), every owner acts as
  // one until someone takes it, so the org can never be locked out of owner changes.
  const primaryOwner = org.data?.primary_owner_account_id ?? null;
  const isPrimaryOwner =
    roles.includes('owner') && (primaryOwner === null || primaryOwner === account.id);

  return {
    orgId,
    accountId: account.id,
    roles,
    isPrimaryOwner,
    customRole: activeCustomRole
      ? { id: activeCustomRole.id, name: activeCustomRole.name }
      : null,
    permissions: resolveOrgPermissions({
      roles,
      customRolePermissions: activeCustomRole
        ? (activeCustomRole.permissions as string[])
        : null,
      builtinOverrides,
      billingGranted: Boolean(billing.data),
    }),
  };
}

/** Asserts the caller holds `permission` in the org; returns their access. */
export async function requireOrgPermission(
  authUserId: string,
  orgId: string,
  permission: OrgPermissionKey,
  options?: { includePrimaryRole?: boolean },
): Promise<OrgAccessVM> {
  const access = await loadOrgAccess(authUserId, orgId, options);
  if (!access.permissions.includes(permission)) {
    throw new ForbiddenException(
      `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
    );
  }
  return access;
}
