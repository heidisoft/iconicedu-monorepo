import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { getClassroomActions } from '@iconicedu/web/lib/admin/org-access.server';
import { loadClassroomDefaults } from '@iconicedu/web/lib/admin/classroom-defaults.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { getActiveParticipantProfiles } from '@iconicedu/web/lib/admin/participants';
import {
  listActiveOrgSubjectCatalog,
  mapOrgSubjectRowsToOptions,
} from '@iconicedu/web/lib/subjects/queries/org-subject-catalog.query';
import { LearningSpaceForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-space-form';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  CLASSROOM_VIEWS,
  classroomListHref,
  resolveClassroomView,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';

export const metadata: Metadata = { title: 'Admin · New Classroom' };

export default async function NewClassroomPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  // The list this page was opened from: highlighted in the menu, and where Back and Save return.
  const listView = resolveClassroomView((await searchParams).from);
  const listHref = classroomListHref(orgSlug, listView);
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const actions = await getClassroomActions(org.id);
  // People who may only look at classrooms go back to the list.
  if (!actions.create) redirect(listHref);

  const [participantOptions, subjectCatalogResponse, profileResponse, classroomDefaults] =
    await Promise.all([
      getActiveParticipantProfiles(org.id),
      listActiveOrgSubjectCatalog(supabase, org.id),
      supabase
        .from('profiles')
        .select('timezone')
        .eq('account_id', account.id)
        .is('deleted_at', null)
        .limit(1)
        .maybeSingle<{ timezone: string | null }>(),
      loadClassroomDefaults(org.id),
    ]);

  const subjectOptions = mapOrgSubjectRowsToOptions(subjectCatalogResponse.data);
  const defaultTimezone = profileResponse.data?.timezone ?? null;

  return (
    <AdminPageShell
      title="New Classroom"
      menu={<AdminAreaMenu area="classrooms" activeId={listView} />}
    >
      <AdminPageHeading
        back={{ href: listHref, label: CLASSROOM_VIEWS[listView].label }}
        title="New Classroom"
        description="Configure the basics, participants, and schedule for a new classroom."
      />

      <LearningSpaceForm
        orgSlug={orgSlug}
        backHref={listHref}
        participantOptions={participantOptions}
        subjectOptions={subjectOptions}
        defaultScheduleTimezone={defaultTimezone}
        mode="create"
        classroomDefaults={classroomDefaults}
      />
    </AdminPageShell>
  );
}
