import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RolesManagementDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/roles/roles-management-dashboard';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { enablePaymentProviders } from '@iconicedu/web/flags';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = {
  title: 'Admin · Roles & Permissions',
  description: 'Manage roles and permissions for organization members.',
};

export default async function AdminRolesSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);

  if (!org) {
    notFound();
  }

  return (
    <AdminPageShell title="Roles & permissions" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Roles & Permissions"
        description="Who runs the organization, what each role can do, and custom roles for staff."
      />
      <RolesManagementDashboard
        orgId={org.id}
        showOrganizationGrants={await enablePaymentProviders.run({
          identify: { orgId: org.id },
        })}
      />
    </AdminPageShell>
  );
}
