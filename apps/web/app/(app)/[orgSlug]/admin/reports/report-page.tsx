import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import {
  REPORT_PERMISSIONS,
  type ReportId,
  type ReportVM,
} from '@iconicedu/shared-types';

import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import {
  hasOrgPermission,
  requireAdminPermission,
} from '@iconicedu/web/lib/admin/org-access.server';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { enableDedicatedStaff } from '@iconicedu/web/flags';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

import { ReportRangeBar } from './report-range-bar';
import { readReportQuery, reportSection, type ReportPageQuery } from './report-sections';
import { ReportSkeleton } from './report-skeleton';
import { ReportView } from './report-view';

export async function renderReportPage(
  orgSlug: string,
  report: ReportId,
  searchParams: Record<string, string | string[] | undefined>,
) {
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  await requireAdminPermission(orgSlug, REPORT_PERMISSIONS[report]);
  if (report === 'staff' && !(await dedicatedStaffEnabled(orgSlug))) notFound();
  const { label, description } = reportSection(report);
  const query = readReportQuery(searchParams);
  return (
    <AdminPageShell
      title="Reports"
      menu={<AdminAreaMenu area="reports" activeId={report} />}
    >
      <AdminPageHeading title={label} description={description} />
      <ReportRangeBar query={query} />
      {/* A new period shows the skeleton again instead of the old figures. */}
      <Suspense
        key={JSON.stringify([report, query])}
        fallback={<ReportSkeleton report={report} />}
      >
        <ReportContent orgId={org.id} report={report} query={query} />
      </Suspense>
    </AdminPageShell>
  );
}

async function dedicatedStaffEnabled(orgSlug: string): Promise<boolean> {
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  return enableDedicatedStaff.run({ identify: { profileId: profileResponse.data?.id } });
}

async function ReportContent({
  orgId,
  report,
  query,
}: {
  orgId: string;
  report: ReportId;
  query: ReportPageQuery;
}) {
  let data: ReportVM;
  try {
    data = await createApiClient(await createSupabaseServerClient()).get<ReportVM>(
      `/orgs/${encodeURIComponent(orgId)}/reports/${report}`,
      query,
      { cache: 'no-store' },
    );
  } catch (error) {
    // The API explains a range it can't cover; anything else is ours to apologise for.
    const refused = error instanceof ApiHttpError && error.status === 400;
    return (
      <div role="alert">
        <AdminEmptyState
          title={refused ? 'Choose another period' : 'We couldn’t load this report'}
          description={refused ? error.message : 'Please try again in a moment.'}
        />
      </div>
    );
  }
  return (
    <ReportView
      orgId={orgId}
      data={data}
      query={query}
      canExport={(await hasOrgPermission(orgId, 'reports.export')) ?? false}
    />
  );
}
