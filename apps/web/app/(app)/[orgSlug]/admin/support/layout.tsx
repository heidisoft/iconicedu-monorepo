import type { ReactNode } from 'react';

import { requireAdminPermission } from '@iconicedu/web/lib/admin/org-access.server';

/** Needs `support.answer` (Settings → Roles & permissions). The API checks it again. */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireAdminPermission(orgSlug, 'support.answer');
  return children;
}
