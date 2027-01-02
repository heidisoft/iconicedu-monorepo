import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { ModerationQueue } from './moderation-queue';

export const metadata: Metadata = { title: 'Admin · Reported messages' };

export default async function ModerationPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ report?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const { report } = await searchParams;
  return (
    <AdminPageShell title="Reported messages" menu={<AdminAreaMenu area="channels" />}>
      <AdminPageHeading
        title="Reported messages"
        description="What people have reported, and what was done about it. Everything you do here is kept in the audit log."
      />
      <ModerationQueue
        orgId={org.id}
        initialReportId={typeof report === 'string' ? report : null}
      />
    </AdminPageShell>
  );
}
