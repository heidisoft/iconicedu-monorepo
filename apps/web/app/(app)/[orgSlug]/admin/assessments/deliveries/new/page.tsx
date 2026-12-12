import type { Metadata } from 'next';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { notFound, redirect } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createAssessmentApiClient } from '@iconicedu/web/lib/assessments/api';
import { DeliveryForm } from '@iconicedu/web/components/assessments/delivery-form';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = { title: 'Admin · New Delivery' };

export default async function NewDeliveryPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  // People who may only look at assessments go back to the list.
  if (!(await getAdminActions(org.id)).assessments.assign)
    redirect(`/${orgSlug}/admin/assessments/deliveries`);

  const api = createAssessmentApiClient(supabase);
  const { tests } = await api
    .listTests(org.id, { limit: 200 })
    .catch(() => ({ tests: [], total: 0 }));

  return (
    <AdminPageShell title="New Delivery" menu={<AdminAreaMenu area="assessments" />}>
      <AdminPageHeading
        back={{
          href: `/${orgSlug}/admin/assessments/deliveries`,
          label: 'All deliveries',
        }}
        title="New Delivery"
        description="Assign a test to students or generate a public shareable link."
      />

      <DeliveryForm orgId={org.id} orgSlug={orgSlug} tests={tests} />
    </AdminPageShell>
  );
}
