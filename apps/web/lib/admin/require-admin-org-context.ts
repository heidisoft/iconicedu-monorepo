import { requireEffectiveActorContext } from '@iconicedu/web/lib/family-view/actor-context';
import { getUserRoles } from '@iconicedu/web/lib/profile/queries/roles.query';
import type { OrgPermissionKey } from '@iconicedu/shared-types';

import {
  AdminPermissionError,
  assertOrgPermission,
} from '@iconicedu/web/lib/admin/org-permission.server';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export type AdminOrgContextSuccess = {
  ok: true;
  orgId: string;
  actorProfileId: string;
};

export type AdminOrgContextFailure = {
  ok: false;
  status: number;
  message: string;
};

export type AdminOrgContextResult = AdminOrgContextSuccess | AdminOrgContextFailure;

export class AdminOrgContextError extends Error {
  status: number;

  constructor(context: AdminOrgContextFailure) {
    super(context.message);
    this.name = 'AdminOrgContextError';
    this.status = context.status;
  }
}

function isAllowedAdminRole(roleKey: string | null | undefined) {
  return roleKey === 'owner' || roleKey === 'admin' || roleKey === 'staff';
}

/**
 * Checks the caller is an owner, admin or staff member of the org. With
 * `permission`, also that their role holds it (asked of apps/api).
 */
export async function requireAdminOrgContext(
  orgId: string,
  options?: {
    allowStaff?: boolean;
    permission?: OrgPermissionKey;
    /** Count team permissions too: see assertOrgPermission. */
    teams?: boolean;
  },
): Promise<AdminOrgContextResult> {
  const supabase = await createSupabaseServerClient();
  let actor;
  try {
    actor = await requireEffectiveActorContext(supabase, { orgId });
  } catch {
    return { ok: false as const, status: 401, message: 'Unauthorized' };
  }
  if (actor.isViewingAsChild) {
    return {
      ok: false as const,
      status: 403,
      message: 'Switch back to Parent to perform this action.',
    };
  }

  const rolesResponse = await getUserRoles(
    supabase,
    actor.account.id,
    actor.account.org_id,
  );
  if (rolesResponse.error) {
    return { ok: false as const, status: 500, message: rolesResponse.error.message };
  }

  const hasAdminRole = (rolesResponse.data ?? []).some((role) =>
    isAllowedAdminRole(role.role_key),
  );
  if (!hasAdminRole) {
    return { ok: false as const, status: 403, message: 'Forbidden' };
  }
  if (options?.permission) {
    try {
      await assertOrgPermission(supabase, orgId, options.permission, {
        teams: options.teams,
      });
    } catch (error) {
      if (error instanceof AdminPermissionError) {
        return { ok: false as const, status: error.status, message: error.message };
      }
      throw error;
    }
  }

  return {
    ok: true as const,
    orgId,
    actorProfileId: actor.profile.id,
  };
}

export function throwAdminOrgContextError(
  context: AdminOrgContextResult,
): asserts context is AdminOrgContextSuccess {
  if (!context.ok) {
    throw new AdminOrgContextError(context);
  }
}
