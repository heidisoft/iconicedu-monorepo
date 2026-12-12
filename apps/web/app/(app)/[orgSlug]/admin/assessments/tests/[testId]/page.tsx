import type { Metadata } from 'next';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { PermissionFieldset } from '@iconicedu/web/components/admin/permission-fieldset';
import { notFound } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createAssessmentApiClient } from '@iconicedu/web/lib/assessments/api';
import { Badge } from '@iconicedu/ui-web';
import { Zap, LayoutList, Pencil } from 'lucide-react';
import { TestBuilder } from '@iconicedu/web/components/assessments/test-builder';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = { title: 'Admin · Test Builder' };

export default async function TestBuilderPage({
  params,
}: {
  params: Promise<{ orgSlug: string; testId: string }>;
}) {
  const { orgSlug, testId } = await params;
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const actions = (await getAdminActions(org.id)).assessments;

  const api = createAssessmentApiClient(supabase);
  const test = await api.getTest(testId, org.id).catch(() => null);
  if (!test) notFound();

  const ModeIcon = test.mode === 'adaptive' ? Zap : LayoutList;

  return (
    <AdminPageShell title={test.title} menu={<AdminAreaMenu area="assessments" />}>
      <AdminPageHeading
        back={{ href: `/${orgSlug}/admin/assessments/tests`, label: 'Tests' }}
        title={test.title}
        badges={
          <>
            <Badge variant="secondary" className="gap-1 shrink-0">
              <Pencil className="h-3 w-3" /> Editing
            </Badge>
            <Badge
              variant={test.mode === 'adaptive' ? 'default' : 'secondary'}
              className="flex shrink-0 items-center gap-1.5"
            >
              <ModeIcon className="h-3 w-3" />
              {test.mode === 'adaptive' ? 'Adaptive' : 'Standard'}
            </Badge>
          </>
        }
        description={
          test.mode === 'adaptive'
            ? 'Configure skill pools and adaptive rules'
            : 'Manage sections and questions'
        }
      />

      <PermissionFieldset
        allowed={actions.author}
        reason="Your role can view tests but not change them."
      >
        <TestBuilder test={test} orgId={org.id} orgSlug={orgSlug} />
      </PermissionFieldset>
    </AdminPageShell>
  );
}
