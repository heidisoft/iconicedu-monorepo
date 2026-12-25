import { notFound } from 'next/navigation';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { StaffTeamsManager } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/staff-teams-manager';
import { enableDedicatedStaff } from '@iconicedu/web/flags';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

/** Staff teams (ADR-036), part of dedicated staff (enable-dedicated-staff). */
export default async function StaffTeamsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const enabled = await enableDedicatedStaff.run({
    identify: { profileId: profileResponse.data?.id },
  });
  if (!enabled) notFound();

  return (
    <AdminPageShell title="Teams" menu={<AdminAreaMenu area="users" activeId="teams" />}>
      <StaffTeamsManager orgId={org.id} />
    </AdminPageShell>
  );
}
