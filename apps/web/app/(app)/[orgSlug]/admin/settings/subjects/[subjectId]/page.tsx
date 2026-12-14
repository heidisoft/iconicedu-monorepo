import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { SubjectEditor } from './subject-editor';

export const metadata: Metadata = {
  title: 'Admin · Subject',
  description: 'A subject’s details, tutor pay, family price and class offering.',
};

export default async function AdminSubjectPage({
  params,
}: {
  params: Promise<{ orgSlug: string; subjectId: string }>;
}) {
  const { orgSlug, subjectId } = await params;
  const org = await buildOrgBySlug(await createSupabaseServerClient(), orgSlug);
  if (!org) notFound();

  return (
    <AdminPageShell title="Subject" menu={<AdminAreaMenu area="settings" />}>
      <SubjectEditor orgId={org.id} orgSlug={orgSlug} subjectId={subjectId} />
    </AdminPageShell>
  );
}
