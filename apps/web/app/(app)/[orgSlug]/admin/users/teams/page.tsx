import type { Metadata } from 'next';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { StaffTeamsManager } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/staff-teams-manager';
import { requireTeamsPageOrg } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/teams-page.server';

export const metadata: Metadata = { title: 'Admin · Teams' };

/** Staff teams (ADR-036), part of dedicated staff (enable-dedicated-staff). */
export default async function StaffTeamsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireTeamsPageOrg(orgSlug);

  return (
    <AdminPageShell title="Teams" menu={<AdminAreaMenu area="users" activeId="teams" />}>
      <StaffTeamsManager
        orgId={org.id}
        orgSlug={orgSlug}
        teamPermissions={org.teamPermissions}
      />
    </AdminPageShell>
  );
}
