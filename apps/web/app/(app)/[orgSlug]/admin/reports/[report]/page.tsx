import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isReportId } from '@iconicedu/shared-types';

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
  return renderReportPage(orgSlug, report, await searchParams);
}
