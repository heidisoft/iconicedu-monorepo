import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { CommunityDashboard } from './community-dashboard';

export const metadata: Metadata = { title: 'Admin · Community' };

export default async function CommunityPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ publish?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const { publish } = await searchParams;
  return (
    <AdminPageShell title="Community" menu={<AdminAreaMenu area="channels" />}>
      <AdminPageHeading
        title="Community"
        description="Posts waiting for you, answers published for everyone to read, and how each topic is going."
      />
      <CommunityDashboard
        orgId={org.id}
        initialPublishId={typeof publish === 'string' ? publish : null}
      />
    </AdminPageShell>
  );
}
