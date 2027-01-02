import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { TutorOptionsGrid } from '@iconicedu/web/components/admin/tutor-options-grid';
import { ExtraLessonsSettingsForm } from '@iconicedu/web/components/admin/extra-lessons-settings-form';
import { OfferClassesSettingsForm } from '@iconicedu/web/components/admin/offer-classes-settings-form';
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
        <div className="flex flex-col gap-4">
          <AdminEditorCard
            title="What tutors may do"
            description="Each change saves at once. A subject left on the academy setting follows it."
          >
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
          </AdminEditorCard>
          <AdminEditorCard
            title="Extra lessons tutors propose"
            description="Where Propose extra lessons is on, a tutor offers one-off lessons from their free times; the family accepts some or all, and pays first if their credit doesn’t cover them. These apply across the academy."
          >
            <ExtraLessonsSettingsForm
              orgId={org.id}
              initial={view.extraLessons}
              canEdit={view.canEdit}
            />
          </AdminEditorCard>
          <AdminEditorCard
            title="New classes tutors offer"
            description="Where Offer new classes is on, a tutor offers a weekly time to a family they teach, for a brother or sister. The family adds or chooses the child and books it at the usual price. This applies across the academy."
          >
            <OfferClassesSettingsForm
              orgId={org.id}
              initial={view.offerClasses}
              canEdit={view.canEdit}
            />
          </AdminEditorCard>
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Tutor options could not be loaded. Reload the page to try again.
        </p>
      )}
    </AdminPageShell>
  );
}
