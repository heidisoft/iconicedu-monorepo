import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { AuditRetention } from './audit-retention';
import { OrgAuditLog } from './org-audit-log';

export const metadata: Metadata = {
  title: 'Admin · Audit log',
  description: 'Every recorded change in the organization.',
};

export default async function AdminAuditLogPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) notFound();

  return (
    <AdminPageShell title="Audit log" menu={<AdminAreaMenu area="system" />}>
      <AdminPageHeading
        title="Admin audit log"
        description="Who changed what across the organization: roles and rules, billing, classrooms, people, moderation and safeguarding reviews. Billing shows for people who can see billing."
      />
      <AuditRetention orgId={org.id} />
      <OrgAuditLog orgId={org.id} />
    </AdminPageShell>
  );
}
