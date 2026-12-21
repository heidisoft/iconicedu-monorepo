import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';

import { enableConversationAudit } from '@iconicedu/web/flags';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { requireAdminPermission } from '@iconicedu/web/lib/admin/org-access.server';

/** Needs the `messages.audit` permission (Settings → Roles & permissions). */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireAdminPermission(orgSlug, 'messages.audit');
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const enabled = await enableConversationAudit.run({
    identify: { profileId: profileResponse.data?.id ?? null },
  });
  if (!enabled) notFound();
  return children;
}
