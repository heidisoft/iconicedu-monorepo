import type { Metadata } from 'next';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { PermissionFieldset } from '@iconicedu/web/components/admin/permission-fieldset';
import { notFound } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createAssessmentApiClient } from '@iconicedu/web/lib/assessments/api';
import { CurriculumTreeEditor } from '@iconicedu/web/components/assessments/curriculum-tree-editor';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = { title: 'Admin · Curriculum · Subject' };

export default async function SubjectTreePage({
  params,
}: {
  params: Promise<{ orgSlug: string; subjectId: string }>;
}) {
  const { orgSlug, subjectId } = await params;
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const actions = (await getAdminActions(org.id)).assessments;

  const api = createAssessmentApiClient(supabase);
  const tree = await api.getSubjectTree(subjectId, org.id).catch(() => null);
  if (!tree) notFound();

  return (
    <AdminPageShell title={tree.subject.name} menu={<AdminAreaMenu area="assessments" />}>
      <PermissionFieldset
        allowed={actions.author}
        reason="Your role can view the curriculum but not change it."
      >
        <CurriculumTreeEditor
          subject={tree.subject}
          domains={tree.domains}
          orgId={org.id}
          back={{ href: `/${orgSlug}/admin/assessments/curriculum`, label: 'Curriculum' }}
        />
      </PermissionFieldset>
    </AdminPageShell>
  );
}
