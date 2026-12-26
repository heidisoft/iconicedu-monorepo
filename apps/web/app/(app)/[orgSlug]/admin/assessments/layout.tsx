import type { ReactNode } from 'react';

import {
  requireAdminPermission,
  requireOrgAddOn,
} from '@iconicedu/web/lib/admin/org-access.server';

/**
 * Needs the Assessments add-on (ADR-040 §8) and the `assessments.view` permission
 * (Settings → Roles & permissions).
 */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireOrgAddOn(orgSlug, 'assessments');
  await requireAdminPermission(orgSlug, 'assessments.view');
  return children;
}
