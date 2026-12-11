import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { OrgGeneralSettingsDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/general/org-general-settings-dashboard';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = {
  title: 'Admin · Organization Settings',
  description: 'The organization’s name, contact details and timezone.',
};

export default async function AdminGeneralSettingsPage({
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

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) {
    notFound();
  }

  return (
    <AdminPageShell
      title="Organization Settings"
      menu={<AdminAreaMenu area="settings" />}
    >
      <AdminPageHeading
        title="Organization Settings"
        description="Your organization’s name, how people reach it, and the timezone it works in."
      />
      <OrgGeneralSettingsDashboard orgId={org.id} />
    </AdminPageShell>
  );
}
