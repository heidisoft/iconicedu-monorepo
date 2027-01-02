import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isSupportQueueView } from '@iconicedu/shared-types';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { SupportQueue } from './support-queue';

export const metadata: Metadata = { title: 'Admin · Support queue' };

export default async function SupportQueuePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const { view } = await searchParams;
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  return (
    <AdminPageShell title="Support queue" menu={<AdminAreaMenu area="channels" />}>
      <AdminPageHeading
        title="Support queue"
        description="Every question asked in support, with who owns it and where it stands. Notes stay between staff; the requester never sees them."
      />
      <SupportQueue
        orgId={org.id}
        orgSlug={orgSlug}
        initialView={isSupportQueueView(view) ? view : undefined}
        meProfileId={profileResponse.data?.id ?? null}
      />
    </AdminPageShell>
  );
}
