import type { Metadata } from 'next';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { PermissionFieldset } from '@iconicedu/web/components/admin/permission-fieldset';
import { notFound } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createAssessmentApiClient } from '@iconicedu/web/lib/assessments/api';
import { Badge } from '@iconicedu/ui-web';
import { ResultsView } from '@iconicedu/web/components/assessments/results-view';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = { title: 'Admin · Session Results' };

export default async function SessionResultPage({
  params,
}: {
  params: Promise<{ orgSlug: string; deliveryId: string; sessionId: string }>;
}) {
  const { orgSlug, deliveryId, sessionId } = await params;
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const actions = (await getAdminActions(org.id)).assessments;

  const api = createAssessmentApiClient(supabase);
  const result = await api.getResult(sessionId).catch(() => null);
  if (!result) {
    const computed = await api.computeResult(sessionId).catch(() => null);
    if (!computed) notFound();
    return (
      <AdminPageShell title="Session Results" menu={<AdminAreaMenu area="assessments" />}>
        <AdminPageHeading
          back={{
            href: `/${orgSlug}/admin/assessments/deliveries/${deliveryId}`,
            label: 'Delivery',
          }}
          title="Session Results"
        />
        <PermissionFieldset
          allowed={actions.grade}
          reason="Your role can view results but not grade them."
        >
          <ResultsView result={computed} showAllReports />
        </PermissionFieldset>
      </AdminPageShell>
    );
  }

  const pct = Math.round(result.percentage ?? 0);
  const skillCount = result.skillScores?.length ?? 0;

  return (
    <AdminPageShell title="Session Results" menu={<AdminAreaMenu area="assessments" />}>
      <AdminPageHeading
        back={{
          href: `/${orgSlug}/admin/assessments/deliveries/${deliveryId}`,
          label: 'Delivery',
        }}
        title="Session Results"
        badges={
          <>
            {result.passed !== null && result.passed !== undefined && (
              <Badge variant={result.passed ? 'default' : 'destructive'}>
                {result.passed ? 'Passed' : 'Not passed'}
              </Badge>
            )}
            <span className="text-sm text-muted-foreground">
              {pct}% · {skillCount} skill{skillCount !== 1 ? 's' : ''} assessed
            </span>
          </>
        }
      />
      <ResultsView result={result} showAllReports />
    </AdminPageShell>
  );
}
