import type { ReactNode } from 'react';

import { requireAdminPermission } from '@iconicedu/web/lib/admin/org-access.server';

/** Needs the `settings.signup` permission (Settings → Roles & permissions). */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  await requireAdminPermission((await params).orgSlug, 'settings.signup');
  return children;
}
