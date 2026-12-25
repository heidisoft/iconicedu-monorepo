import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  STAFF_TEAM_GRANTABLE_PERMISSION_KEYS,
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
    .select('id, primary_role, status')
    .eq('auth_user_id', authUserId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string; primary_role: string | null; status: string }>();
  if (accountError) fail(accountError.message);
  if (!account) throw new ForbiddenException('Not a member of this organization');
  const access = await resolveAccountAccess(supabase, orgId, account, options);
  // As in the database: a suspended account keeps its roles but may use none of them.
  if (account.status !== 'active') return { ...access, permissions: [] };
  return {
    ...access,
    teamPermissions: await loadTeamPermissions(supabase, orgId, authUserId, access),
  };
}

const TEAM_ROLES: readonly RoleKey[] = ['owner', 'admin', 'staff'];

/** ADR-037: the keys the person holds through teams and not through their role. */
async function loadTeamPermissions(
  supabase: ServiceClient,
  orgId: string,
  authUserId: string,
  access: OrgAccessVM,
): Promise<OrgPermissionKey[]> {
  // Only staff can be on a team (is_active_org_staff).
  if (!access.roles.some((role) => TEAM_ROLES.includes(role))) return [];
  // A team can add nothing to a role that already holds every key a team can give.
  if (
    STAFF_TEAM_GRANTABLE_PERMISSION_KEYS.every((key) => access.permissions.includes(key))
  )
    return [];
  const { data, error } = await supabase.rpc('team_permissions_for_user', {
    _org_id: orgId,
    _auth_user_id: authUserId,
  });
  if (error) fail('Could not load team permissions');
  const held = new Set<string>(access.permissions);
  const viaTeams = new Set<string>((data as string[] | null) ?? []);
  // In the catalogue's order, as `permissions` is.
  return (Object.keys(ORG_PERMISSION_DETAILS) as OrgPermissionKey[]).filter(
    (key) => viaTeams.has(key) && !held.has(key),
  );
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
  const [roles, org, customRole, builtinOverrides] = await Promise.all([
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
    loadBuiltinRoleOverrides(supabase, orgId),
  ]);
  if (org.error) fail('Could not load the organization');
  if (customRole.error) fail('Could not load the custom role');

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
