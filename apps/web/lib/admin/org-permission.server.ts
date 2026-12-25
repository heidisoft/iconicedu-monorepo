import {
  ORG_PERMISSION_DETAILS,
  openingPermissions,
  type OrgAccessVM,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';

import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import type { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

type ServerSupabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * Refused because the caller's role lacks a permission (403), or because apps/api
 * could not say what the role allows (503). Admin routes that still write from the
 * web app throw this before writing; their response uses `status`.
 */
export class AdminPermissionError extends Error {
  constructor(
    message: string,
    readonly status: 403 | 503,
  ) {
    super(message);
    this.name = 'AdminPermissionError';
  }
}

/** The HTTP status for an error thrown by an admin write: the refusal's own, if it has one. */
export function adminErrorStatus(error: unknown, fallback = 500): number {
  return error instanceof AdminPermissionError || error instanceof ApiHttpError
    ? error.status
    : fallback;
}

/**
 * Throws AdminPermissionError unless the signed-in person holds `permission` in the
 * org. apps/api resolves roles, custom roles and the org's own Admin and Staff sets;
 * when it cannot be asked this refuses rather than guesses.
 */
export async function assertOrgPermission(
  supabase: ServerSupabase,
  orgId: string,
  permission: OrgPermissionKey,
  /**
   * Also the team permissions in use (ADR-037). Only for a route that hands the work to
   * apps/api, which checks it on the record; never before the web app writes itself.
   */
  options: { teams?: boolean } = {},
): Promise<void> {
  let access: OrgAccessVM;
  try {
    access = await createApiClient(supabase).get<OrgAccessVM>(
      `/org-access/${encodeURIComponent(orgId)}/me`,
      {},
      { cache: 'no-store' },
    );
  } catch (error) {
    if (error instanceof ApiHttpError && (error.status === 401 || error.status === 403)) {
      throw new AdminPermissionError('Forbidden', 403);
    }
    throw new AdminPermissionError('Could not check your permissions. Try again.', 503);
  }
  const held = options.teams ? openingPermissions(access) : access.permissions;
  if (!held.includes(permission)) {
    throw new AdminPermissionError(
      `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
      403,
    );
  }
}
