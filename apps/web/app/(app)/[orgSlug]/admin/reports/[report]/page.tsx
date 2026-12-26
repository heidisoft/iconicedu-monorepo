import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isReportId, REPORT_ADD_ONS } from '@iconicedu/shared-types';

import { requireOrgAddOn } from '@iconicedu/web/lib/admin/org-access.server';

import { renderReportPage } from '../report-page';
import { reportSection } from '../report-sections';

type Params = Promise<{ orgSlug: string; report: string }>;

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { report } = await params;
  return {
    title: isReportId(report)
      ? `Admin · ${reportSection(report).label} report`
      : 'Admin · Reports',
  };
}

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, report } = await params;
  // The overview has the area's own address.
  if (!isReportId(report) || report === 'overview') notFound();
  // A report of an add-on exists only while it is on (ADR-040 §8).
  const addOn = REPORT_ADD_ONS[report];
  if (addOn) await requireOrgAddOn(orgSlug, addOn);
  return renderReportPage(orgSlug, report, await searchParams);
}
