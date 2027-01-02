import type { Metadata } from 'next';

import { renderBillingSectionPage } from './billing-section-page';
import { resolveBillingSection } from './billing-sections';

export const metadata: Metadata = {
  title: 'Admin · Billing',
  description: 'Review bills, approve refunds and resolve payment exceptions.',
};

export default async function AdminBillingOperationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const { section } = await searchParams;
  const legacySection = typeof section === 'string' ? section : undefined;
  return renderBillingSectionPage(
    orgSlug,
    resolveBillingSection(legacySection),
    Boolean(legacySection),
  );
}
