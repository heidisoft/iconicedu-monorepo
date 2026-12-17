import type { ReactNode } from 'react';

import { requireAdminPermission } from '@iconicedu/web/lib/admin/org-access.server';

/** Needs the `reports.view` permission (Settings → Roles & permissions). */
export default async function ReportsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireAdminPermission(orgSlug, 'reports.view');
  return children;
}
