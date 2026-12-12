import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { enableMemberPolicies } from '@iconicedu/web/flags';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { OrgAuditLog } from './org-audit-log';

export const metadata: Metadata = {
  title: 'Admin · Audit log',
  description: 'Changes to roles, permissions and member rules.',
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
  if (!(await enableMemberPolicies.run({ identify: { orgId: org.id } }))) notFound();

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) notFound();

  return (
    <AdminPageShell title="Audit log" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Admin audit log"
        description="Who changed roles, permissions and member rules, and who deleted other people's messages. Billing changes have their own log under Payments."
      />
      <OrgAuditLog orgId={org.id} />
    </AdminPageShell>
  );
}
