import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { enableDedicatedStaff } from '@iconicedu/web/flags';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { FamiliesDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/families-dashboard';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = {
  title: 'Admin · Families',
  description: 'Browse families, links, and pending invites.',
};

export default async function AdminFamiliesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);

  if (!org) {
    notFound();
  }
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const staffEnabled = await enableDedicatedStaff.run({
    identify: { profileId: profileResponse.data?.id },
  });

  return (
    <AdminPageShell title="Manage families" menu={<AdminAreaMenu area="users" />}>
      <FamiliesDashboard
        orgSlug={orgSlug}
        staffOrgId={staffEnabled ? org.id : undefined}
      />
    </AdminPageShell>
  );
}
