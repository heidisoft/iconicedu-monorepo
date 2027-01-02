import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ClassroomDefaultsDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/classrooms/classroom-defaults-dashboard';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export const metadata: Metadata = {
  title: 'Admin · Classroom Settings',
  description: 'The meeting providers, colour and icon new classrooms start with.',
};

export default async function AdminClassroomSettingsPage({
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
    <AdminPageShell title="Classroom Settings" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Classroom Settings"
        description="What every new classroom starts with: where lessons meet online, and how the classroom looks."
      />
      <ClassroomDefaultsDashboard orgId={org.id} orgSlug={orgSlug} />
    </AdminPageShell>
  );
}
