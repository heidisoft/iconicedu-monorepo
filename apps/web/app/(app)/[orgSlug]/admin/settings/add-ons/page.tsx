import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { orgAddOnsApi } from '@iconicedu/web/lib/api/org-add-ons';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

import { AddOnsDashboard } from './add-ons-dashboard';

export const metadata: Metadata = {
  title: 'Admin · Add-ons',
  description: 'Switch on the parts of the academy you use beyond the core package.',
};

export default async function AdminAddOnsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const view = await orgAddOnsApi
    .list(createApiClient(supabase), org.id)
    .catch(() => null);

  return (
    <AdminPageShell title="Add-ons" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Add-ons"
        description="Classrooms, live lessons, messages, booking, family billing and tutor pay are always on. Switch on the extras your academy uses. Switching one off hides it and keeps its data."
      />
      {view ? (
        <AddOnsDashboard orgId={org.id} initial={view} />
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Add-ons could not be loaded. Reload the page to try again.
        </p>
      )}
    </AdminPageShell>
  );
}
