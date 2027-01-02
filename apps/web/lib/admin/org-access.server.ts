import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import {
  hasAddOn,
  openingPermissions,
  type OrgAccessVM,
  type OrgAddOnKey,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import {
  adminPermissionCheck,
  adminActionPermissions,
  firstAdminHref,
  type AdminActionPermissions,
  type ClassroomActionPermissions,
} from '@iconicedu/web/lib/admin/admin-permissions';

/**
 * The signed-in person's roles and permissions in an org, asked of apps/api once per
 * request. Null when the API cannot answer; callers then fall back to the admin-role
 * check, and the API still refuses anything the person may not do.
 */
export const getOrgAccess = cache(async (orgId: string): Promise<OrgAccessVM | null> => {
  try {
    const supabase = await createSupabaseServerClient();
    return await createApiClient(supabase).get<OrgAccessVM>(
      `/org-access/${encodeURIComponent(orgId)}/me`,
      {},
      { cache: 'no-store' },
    );
  } catch {
    return null;
  }
});

/**
 * Whether the signed-in person holds `permission` in an org: null when the API can't
 * say, so callers can leave the decision to the API, which checks it again.
 */
export async function hasOrgPermission(
  orgId: string,
  permission: OrgPermissionKey,
): Promise<boolean | null> {
  const access = await getOrgAccess(orgId);
  return access ? access.permissions.includes(permission) : null;
}

/**
 * hasOrgPermission, counting the team permissions in use (ADR-037): for showing a
 * classroom action, or a server action that hands the work to apps/api, which checks it
 * on the record. Never before the web app writes itself.
 */
export async function mayUseOnSomeRecord(
  orgId: string,
  permission: OrgPermissionKey,
): Promise<boolean | null> {
  const access = await getOrgAccess(orgId);
  return access ? openingPermissions(access).includes(permission) : null;
}

/**
 * For an admin area's layout: sends people without `permission` to the first admin page
 * they may open, or home when there is none (also when apps/api cannot answer). The
 * middleware already refuses them with a 403 before the page renders; this is the
 * second line.
 */
export async function requireAdminPermission(
  orgSlug: string,
  /** One permission, or several of which any will do. */
  permission: OrgPermissionKey | readonly OrgPermissionKey[],
): Promise<void> {
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const access = await getOrgAccess(org.id);
  // Unanswered means unknown, not allowed: a page is never opened on a guess.
  if (!access) redirect(`/${orgSlug}`);
  // Team permissions in use open the area too; the API filters its records (ADR-037).
  const can = adminPermissionCheck(openingPermissions(access));
  const accepted: readonly OrgPermissionKey[] =
    typeof permission === 'string' ? [permission] : permission;
  if (accepted.some((key) => can(key))) return;
  redirect(firstAdminHref(`/${orgSlug}`, can) ?? `/${orgSlug}`);
}

/**
 * For the layout of an add-on's pages (ADR-040 §8): 404 while the organization has it
 * off, also when apps/api cannot answer. The API refuses its endpoints the same way.
 */
export async function requireOrgAddOn(
  orgSlug: string,
  addOn: OrgAddOnKey,
): Promise<void> {
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  if (!hasAddOn(await getOrgAccess(org.id), addOn)) notFound();
}

/**
 * The actions the signed-in person may take in each admin area. Pages pass these to
 * client components to hide buttons; the server still refuses what they may not do.
 */
export async function getAdminActions(orgId: string): Promise<AdminActionPermissions> {
  const access = await getOrgAccess(orgId);
  return adminActionPermissions(
    adminPermissionCheck(access ? openingPermissions(access) : undefined),
  );
}

export async function getClassroomActions(
  orgId: string,
): Promise<ClassroomActionPermissions> {
  return (await getAdminActions(orgId)).classrooms;
}
