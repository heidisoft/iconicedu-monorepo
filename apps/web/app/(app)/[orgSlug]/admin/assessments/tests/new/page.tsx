import type { Metadata } from 'next';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { notFound, redirect } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { TestForm } from '@iconicedu/web/components/assessments/test-form';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = { title: 'Admin · New Test' };

export default async function NewTestPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  // People who may only look at assessments go back to the list.
  if (!(await getAdminActions(org.id)).assessments.author)
    redirect(`/${orgSlug}/admin/assessments/tests`);

  return (
    <AdminPageShell title="New Test" menu={<AdminAreaMenu area="assessments" />}>
      <AdminPageHeading
        back={{ href: `/${orgSlug}/admin/assessments/tests`, label: 'Tests' }}
        title="New Test"
        description="Create a static or adaptive test. You can add questions after saving."
      />

      <TestForm orgId={org.id} orgSlug={orgSlug} />
    </AdminPageShell>
  );
}
