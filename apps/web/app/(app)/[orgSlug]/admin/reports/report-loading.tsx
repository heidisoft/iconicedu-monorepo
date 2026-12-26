'use client';

import { useParams } from 'next/navigation';
import { isReportId } from '@iconicedu/shared-types';
import { AdminPageLoading } from '@iconicedu/web/components/admin/admin-page-loading';
import { AdminHeadingSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';

import { ReportSkeleton } from './report-skeleton';

/** The whole page while it opens, shaped like the report in the URL. */
export function ReportLoading() {
  const report = useParams()?.report;
  return (
    <AdminPageLoading title="Reports" area="reports">
      <AdminHeadingSkeleton />
      <ReportSkeleton report={isReportId(report) ? report : 'overview'} />
    </AdminPageLoading>
  );
}
