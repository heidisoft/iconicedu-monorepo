import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { LearningSpacesDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-spaces-dashboard';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { resolveClassroomView } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';
import { getClassroomActions } from '@iconicedu/web/lib/admin/org-access.server';

export const metadata: Metadata = {
  title: 'Admin · Classrooms',
  description: 'Review and manage classrooms, subjects, and visibility settings.',
};

export default async function AdminLearningSpacesPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const view = resolveClassroomView((await searchParams).view);
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);

  if (!org) {
    notFound();
  }
  const actions = await getClassroomActions(org.id);

  return (
    <AdminPageShell
      title="Classrooms"
      menu={<AdminAreaMenu area="classrooms" activeId={view} />}
    >
      <LearningSpacesDashboard
        key={view}
        orgSlug={orgSlug}
        view={view}
        actions={actions}
      />
    </AdminPageShell>
  );
}
