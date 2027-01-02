import type { Metadata } from 'next';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { notFound, redirect } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { ItemEditor } from '@iconicedu/web/components/assessments/item-editor';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = { title: 'Admin · New Question' };

export default async function NewItemPage({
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
    redirect(`/${orgSlug}/admin/assessments/items`);

  return (
    <AdminPageShell title="New Question" menu={<AdminAreaMenu area="assessments" />}>
      <AdminPageHeading
        back={{ href: `/${orgSlug}/admin/assessments/items`, label: 'Item Bank' }}
        title="New Question"
        description="Create a new question for the item bank. Tag it to a skill so it can be assembled into tests."
      />

      <ItemEditor orgId={org.id} orgSlug={orgSlug} />
    </AdminPageShell>
  );
}
