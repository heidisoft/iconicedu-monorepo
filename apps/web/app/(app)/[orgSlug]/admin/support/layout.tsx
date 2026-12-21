import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';

import { enableSupportQueue } from '@iconicedu/web/flags';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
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
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const enabled = await enableSupportQueue.run({
    identify: { profileId: profileResponse.data?.id ?? null },
  });
  if (!enabled) notFound();
  return children;
}
