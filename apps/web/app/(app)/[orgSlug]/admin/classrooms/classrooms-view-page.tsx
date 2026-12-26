import { notFound } from 'next/navigation';

import {
  CLASSROOM_VIEWS,
  type ClassroomViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';
import { LearningSpacesDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-spaces-dashboard';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { getClassroomActions } from '@iconicedu/web/lib/admin/org-access.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

export async function renderClassroomsViewPage(orgSlug: string, view: ClassroomViewId) {
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const actions = await getClassroomActions(org.id);
  return (
    <AdminPageShell
      title={CLASSROOM_VIEWS[view].title}
      menu={<AdminAreaMenu area="classrooms" activeId={view} />}
    >
      <LearningSpacesDashboard orgSlug={orgSlug} view={view} actions={actions} />
    </AdminPageShell>
  );
}
