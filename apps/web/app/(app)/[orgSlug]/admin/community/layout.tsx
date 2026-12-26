import type { ReactNode } from 'react';

import { requireAdminPermission } from '@iconicedu/web/lib/admin/org-access.server';

/**
 * Needs `community.moderate`. No flag check: waiting posts and public pages must stay
 * manageable while the community is switched off.
 */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireAdminPermission(orgSlug, 'community.moderate');
  return children;
}
