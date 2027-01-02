import type { Metadata } from 'next';

import { renderReportPage } from './report-page';

export const metadata: Metadata = { title: 'Admin · Reports' };

export default async function ReportsOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return renderReportPage((await params).orgSlug, 'overview', await searchParams);
}
