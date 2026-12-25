import type { Metadata } from 'next';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { StaffTeamForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/staff-team-form';
import { requireTeamsPageOrg } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/teams-page.server';

export const metadata: Metadata = { title: 'Admin · Team' };

/** A staff team's own page (ADR-036), where it is edited or archived. */
export default async function StaffTeamPage({
  params,
}: {
  params: Promise<{ orgSlug: string; teamId: string }>;
}) {
  const { orgSlug, teamId } = await params;
  const org = await requireTeamsPageOrg(orgSlug);

  return (
    <AdminPageShell title="Team" menu={<AdminAreaMenu area="users" activeId="teams" />}>
      <StaffTeamForm
        orgId={org.id}
        orgSlug={orgSlug}
        teamId={teamId}
        teamPermissions={org.teamPermissions}
      />
    </AdminPageShell>
  );
}
