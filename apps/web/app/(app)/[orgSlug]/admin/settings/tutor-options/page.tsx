import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { TutorOptionsGrid } from '@iconicedu/web/components/admin/tutor-options-grid';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorOptionsApi } from '@iconicedu/web/lib/api/tutor-options';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export const metadata: Metadata = {
  title: 'Admin · Tutor options',
  description: 'Choose what tutors may do themselves, for everyone or for one subject.',
};

export default async function AdminTutorOptionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const view = await tutorOptionsApi
    .org(createApiClient(supabase), org.id)
    .catch(() => null);

  return (
    <AdminPageShell title="Tutor options" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Tutor options"
        description="What tutors may do themselves. Set the academy default, then change it for a subject. To change it for one tutor, open them in Users."
      />
      {view ? (
        <TutorOptionsGrid
          orgId={org.id}
          caption="Tutor options for the academy and each subject"
          subjects={view.subjects}
          initialRules={view.rules}
          canEdit={view.canEdit}
          rows={[
            { key: 'organization', label: 'Every tutor', scope: 'organization' },
            ...view.subjects.map((subject) => ({
              key: `subject:${subject.id}`,
              label: subject.name,
              scope: 'subject' as const,
              subjectId: subject.id,
            })),
          ]}
        />
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Tutor options could not be loaded. Reload the page to try again.
        </p>
      )}
    </AdminPageShell>
  );
}
