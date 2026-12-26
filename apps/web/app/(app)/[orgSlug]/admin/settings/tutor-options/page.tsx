import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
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
        <>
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
          <section
            className="flex flex-col gap-3"
            aria-labelledby="extra-lessons-heading"
          >
            <div>
              <h2 id="extra-lessons-heading" className="text-base font-semibold">
                Extra lessons tutors propose
              </h2>
              <p className="text-sm text-muted-foreground">
                Where Propose extra lessons is on, a tutor offers one-off lessons from
                their free times; the family accepts some or all, and pays first if their
                credit doesn’t cover them. These apply across the academy.
              </p>
            </div>
            <ExtraLessonsSettingsForm
              orgId={org.id}
              initial={view.extraLessons}
              canEdit={view.canEdit}
            />
          </section>
          <section
            className="flex flex-col gap-3"
            aria-labelledby="offer-classes-heading"
          >
            <div>
              <h2 id="offer-classes-heading" className="text-base font-semibold">
                New classes tutors offer
              </h2>
              <p className="text-sm text-muted-foreground">
                Where Offer new classes is on, a tutor offers a weekly time to a family
                they teach, for a brother or sister. The family adds or chooses the child
                and books it at the usual price. This applies across the academy.
              </p>
            </div>
            <OfferClassesSettingsForm
              orgId={org.id}
              initial={view.offerClasses}
              canEdit={view.canEdit}
            />
          </section>
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Tutor options could not be loaded. Reload the page to try again.
        </p>
      )}
    </AdminPageShell>
  );
}
