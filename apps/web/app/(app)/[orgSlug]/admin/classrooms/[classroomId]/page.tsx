import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { Badge } from '@iconicedu/ui-web';
import { hasAddOn } from '@iconicedu/shared-types';

import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import {
  getClassroomActions,
  getOrgAccess,
} from '@iconicedu/web/lib/admin/org-access.server';
import { AuditEventList } from '@iconicedu/web/components/audit/audit-event-list';
import { DedicatedStaffEditor } from '@iconicedu/web/components/admin/dedicated-staff-editor';
import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { ClassChangesPanel } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/[classroomId]/class-changes-panel';
import { ClassroomBillingPanel } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/[classroomId]/classroom-billing-panel';
import { loadClassroomDefaults } from '@iconicedu/web/lib/admin/classroom-defaults.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { getActiveParticipantProfiles } from '@iconicedu/web/lib/admin/participants';
import { getLearningSpaceDetail } from '@iconicedu/web/lib/admin/learning-space-detail';
import { getSubjectOptionsOrDefaults } from '@iconicedu/web/lib/api/subject-catalog';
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

export const metadata: Metadata = { title: 'Admin · Edit Classroom' };

export default async function EditClassroomPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; classroomId: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { orgSlug, classroomId } = await params;
  // The list this page was opened from: highlighted in the menu, and where Back and Save return.
  const listView = resolveClassroomView((await searchParams).from);
  const listHref = classroomListHref(orgSlug, listView);
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const actions = await getClassroomActions(org.id);
  // People who may only look at classrooms go back to the list.
  if (!actions.update) redirect(listHref);

  const [
    detail,
    participantOptions,
    subjectOptions,
    { profileResponse },
    classroomDefaults,
    orgAccess,
  ] = await Promise.all([
    getLearningSpaceDetail(classroomId).catch(() => null),
    getActiveParticipantProfiles(org.id),
    getSubjectOptionsOrDefaults(supabase, org.id),
    // The person's own profile, from apps/api (ADR-038 4f).
    getDashboardProfileContext(supabase, account.id),
    loadClassroomDefaults(org.id),
    getOrgAccess(org.id),
  ]);

  if (!detail) notFound();

  const defaultTimezone = profileResponse.data?.timezone ?? null;
  // Billing staff see the classroom's prices here; the API checks again.
  const permissions = orgAccess?.permissions ?? [];
  const billingPanel = permissions.includes('billing.view') ? (
    <ClassroomBillingPanel
      orgId={org.id}
      classroomId={classroomId}
      canEdit={permissions.includes('billing.settings')}
      canSwitch={permissions.includes('billing.operate')}
    />
  ) : undefined;
  const changesPanel =
    permissions.includes('billing.view') && permissions.includes('billing.operate') ? (
      <ClassChangesPanel orgId={org.id} classroomId={classroomId} />
    ) : undefined;

  return (
    <AdminPageShell
      title="Edit Classroom"
      menu={<AdminAreaMenu area="classrooms" activeId={listView} />}
    >
      <AdminPageHeading
        back={{ href: listHref, label: CLASSROOM_VIEWS[listView].label }}
        title={detail.basics.title}
        badges={
          <Badge variant="secondary" className="gap-1 shrink-0">
            <Pencil className="h-3 w-3" /> Editing
          </Badge>
        }
        description={detail.basics.subject ?? detail.basics.description ?? undefined}
      />

      <LearningSpaceForm
        orgSlug={orgSlug}
        backHref={listHref}
        participantOptions={participantOptions}
        subjectOptions={subjectOptions}
        defaultScheduleTimezone={defaultTimezone}
        mode="edit"
        initialData={detail}
        canEditSchedule={actions.schedule}
        classroomDefaults={classroomDefaults}
        billingPanel={billingPanel}
        changesPanel={changesPanel}
        historyPanel={
          <AuditEventList
            path={`/audit/${encodeURIComponent(org.id)}/history/classroom/${encodeURIComponent(classroomId)}`}
            ariaLabel="Classroom history"
            emptyTitle="Nothing recorded yet"
            emptyDescription="Changes to this classroom, its staff and its prices appear here."
          />
        }
        staffPanel={
          // Leads and teams are the Dedicated staff & teams add-on (ADR-040 §8).
          hasAddOn(orgAccess, 'dedicated_staff') ? (
            <AdminEditorCard>
              <DedicatedStaffEditor
                orgId={org.id}
                target={{ learningSpaceId: classroomId }}
                teamsHref={`/${orgSlug}/admin/users/teams`}
              />
            </AdminEditorCard>
          ) : undefined
        }
      />
    </AdminPageShell>
  );
}
