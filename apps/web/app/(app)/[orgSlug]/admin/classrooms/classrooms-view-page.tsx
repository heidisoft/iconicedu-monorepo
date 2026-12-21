import { notFound, redirect } from 'next/navigation';
import { isStaffListView } from '@iconicedu/shared-types';

import {
  CLASSROOM_VIEWS,
  classroomListHref,
  type ClassroomViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';
import { LearningSpacesDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-spaces-dashboard';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { enableDedicatedStaff } from '@iconicedu/web/flags';
import { getClassroomActions } from '@iconicedu/web/lib/admin/org-access.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

export async function renderClassroomsViewPage(orgSlug: string, view: ClassroomViewId) {
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const [actions, staffEnabled] = await Promise.all([
    getClassroomActions(org.id),
    enableDedicatedStaff.run({ identify: { profileId: profileResponse.data?.id } }),
  ]);
  if (isStaffListView(view) && !staffEnabled) redirect(classroomListHref(orgSlug, 'all'));
  return (
    <AdminPageShell
      title={CLASSROOM_VIEWS[view].title}
      menu={<AdminAreaMenu area="classrooms" activeId={view} />}
    >
      <LearningSpacesDashboard
        orgSlug={orgSlug}
        view={view}
        actions={actions}
        showStaff={staffEnabled}
      />
    </AdminPageShell>
  );
}
