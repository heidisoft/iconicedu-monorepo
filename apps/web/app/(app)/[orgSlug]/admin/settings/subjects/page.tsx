import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { SubjectCatalogSettingsDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/subjects/subject-catalog-settings-dashboard';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = {
  title: 'Admin · Subjects',
  description: 'Manage the subject catalog used across classrooms and subject pickers.',
};

export default async function AdminSubjectCatalogSettingsPage({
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
    <AdminPageShell title="Subjects" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Subject Catalogue"
        description="Enable or disable subjects available to classrooms in this organisation."
      />
      <SubjectCatalogSettingsDashboard orgId={org.id} />
    </AdminPageShell>
  );
}
