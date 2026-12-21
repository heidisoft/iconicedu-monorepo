import type { ReactNode } from 'react';
import { MODERATION_PERMISSIONS } from '@iconicedu/shared-types';

import { requireAdminPermission } from '@iconicedu/web/lib/admin/org-access.server';

/**
 * Needs `messages.moderate`, or `support.confidential` for confidential reports. No flag
 * check: a report that was sent must stay reachable if reporting is switched off.
 */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireAdminPermission(orgSlug, MODERATION_PERMISSIONS);
  return children;
}
