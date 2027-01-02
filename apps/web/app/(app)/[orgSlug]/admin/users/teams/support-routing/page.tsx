import type { Metadata } from 'next';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { SupportRoutingManager } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/staff-teams-manager';
import { requireTeamsPageOrg } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/teams-page.server';

export const metadata: Metadata = { title: 'Admin · Support routing' };

/** Users → Teams → Support routing (ADR-040 §2). */
export default async function SupportRoutingPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const org = await requireTeamsPageOrg((await params).orgSlug);
  return (
    <AdminPageShell
      title="Support routing"
      menu={<AdminAreaMenu area="users" activeId="teams-routing" />}
    >
      <SupportRoutingManager orgId={org.id} />
    </AdminPageShell>
  );
}
