import type { Metadata } from 'next';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { StaffTeamForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/staff-team-form';
import { requireTeamsPageOrg } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/teams-page.server';

export const metadata: Metadata = { title: 'Admin · New Team' };

/** Creates a staff team (ADR-036). */
export default async function NewStaffTeamPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireTeamsPageOrg(orgSlug);

  return (
    <AdminPageShell
      title="New Team"
      menu={<AdminAreaMenu area="users" activeId="teams" />}
    >
      <StaffTeamForm
        orgId={org.id}
        orgSlug={orgSlug}
        teamPermissions={org.teamPermissions}
      />
    </AdminPageShell>
  );
}
