import type { ReactNode } from 'react';

import {
  requireAdminPermission,
  requireOrgAddOn,
} from '@iconicedu/web/lib/admin/org-access.server';

/**
 * Needs the Community channels add-on (ADR-040 §8) and `community.moderate`. With the
 * add-on off, waiting posts and published pages are kept, hidden, until it is back on.
 */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireOrgAddOn(orgSlug, 'community_channels');
  await requireAdminPermission(orgSlug, 'community.moderate');
  return children;
}
