import type { Metadata } from 'next';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { NewcomerTeamsManager } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/staff-teams-manager';
import { requireTeamsPageOrg } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/teams-page.server';

export const metadata: Metadata = { title: 'Admin · Newcomers' };

/** Users → Teams → Newcomers: who looks after new families and tutors (ADR-040 §2). */
export default async function NewcomersPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const org = await requireTeamsPageOrg((await params).orgSlug);
  return (
    <AdminPageShell
      title="Newcomers"
      menu={<AdminAreaMenu area="users" activeId="teams-newcomers" />}
    >
      <NewcomerTeamsManager orgId={org.id} />
    </AdminPageShell>
  );
}
